import { DirLabel } from "../components/DirLabel";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AppData, StudySettings } from "../lib/types";
import { IconMic, IconSettings, IconStar, IconVolume, IconX } from "../components/Icons";
import { QuizState } from "../lib/quizTypes";
import { buildProblemChoices } from "../engine/session";
import { bookChoiceCount } from "../lib/choiceCount";
import { normalizeReading, normalizeWord, parseNumberLoose } from "../engine/scoring";
import { dirLabel } from "../lib/quiz";
import { speechTarget } from "../lib/speech";
import { HandCanvas, HandCanvasHandle } from "../components/HandCanvas";

interface Props {
  quiz: QuizState;
  data: AppData;
  settings: StudySettings;
  /** 設定シートが開いている間は、設定内のキー操作で解答・次へ進まないようにする */
  settingsOpen?: boolean;
  starred: boolean;
  onToggleStar: () => void;
  onOpenSettings: () => void;
  onSubmit: (correct: boolean, ms: number, partial?: boolean, skipped?: boolean, tooFast?: boolean) => void;
  onNext: () => void;
  onSuspend: () => void;
  onFinish: () => void;
}

const SPEECH_RATES = [0.6, 0.8, 1.0];
const Q_SIZES = [18, 22, 26, 32, 40];
const A_SIZES = [22, 28, 34, 42, 52];
/** 選択肢の大きさ（極小〜特大）。最小でも高さ44pxを割らない倍率 */
export const CHOICE_SCALES = [0.85, 0.92, 1, 1.1, 1.2];

/** 文字サイズは画面幅に合わせて伸びる clamp。固定値にしない（PCでも読みやすく） */
function responsiveFont(base: number, scale: number): string {
  const min = Math.round(base * 0.85);
  const vw = (base * 0.06).toFixed(2);
  const add = Math.round(base * 0.48);
  const max = Math.round(base * 1.6);
  return `calc(clamp(${min}px, ${vw}vw + ${add}px, ${max}px) * ${scale})`;
}

/** 音声認識（Chrome/Edge は webkit 接頭辞）。無い環境では null */
type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>>; resultIndex: number }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

type Phase =
  | { kind: "answering" }
  | { kind: "feedback"; forKey: string; correct: boolean; chosen: string | null; expected: string; tooFast: boolean; mode: "choice" | "typed" | "writing" };

export function QuizView({ quiz, data, settings, settingsOpen = false, starred, onToggleStar, onOpenSettings, onSubmit, onNext, onSuspend, onFinish }: Props) {
  const problem = quiz.current;
  const problemKey = problem ? `${problem.item.id}:${problem.index}:${problem.seed ?? ""}` : "";
  const [phase, setPhase] = useState<Phase>({ kind: "answering" });
  const [typedValue, setTypedValue] = useState("");
  const [selfScore, setSelfScore] = useState<"ok" | "triangle" | "ng" | null>(null);
  // 書き取りは「正解を見る」を挟んでから自己採点する（参照の出題画面の構成）
  // どの問題で開いたかを一緒に持ち、次の問題へ進んだ直後に前問の答えが一瞬出るのを防ぐ
  const [revealedFor, setRevealedFor] = useState<string | null>(null);
  const revealed = problem?.mode === "writing" && revealedFor === problemKey;
  const [listening, setListening] = useState(false);
  const [micNote, setMicNote] = useState("");
  const startRef = useRef<number>(Date.now());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const [timerPhase, setTimerPhase] = useState<"work" | "break" | "long-break">("work");
  const [timerRemaining, setTimerRemaining] = useState(
    (quiz.timer?.workMin ?? 25) * 60_000,
  );
  const timerEndRef = useRef<number>(Date.now() + (quiz.timer?.workMin ?? 25) * 60_000);
  const [completedWork, setCompletedWork] = useState(0);
  const [timerExpiredPending, setTimerExpiredPending] = useState(false);
  const hiddenAtRef = useRef<number | null>(null);
  const answeredCount = quiz.records.length;
  const lang = problem?.item ? (quiz.book.subject === "english" ? "en-US" : "ja-JP") : "ja-JP";

  /** 読み上げ（外部ファイルなし・端末の音声合成） */
  const speakTimer = useRef<number | null>(null);
  const speak = useCallback(
    (text: string, speechLang: string) => {
      if (!text || typeof window === "undefined" || !("speechSynthesis" in window)) return;
      try {
        const synth = window.speechSynthesis;
        synth.cancel();
        if (speakTimer.current !== null) window.clearTimeout(speakTimer.current);
        const u = new SpeechSynthesisUtterance(text);
        u.lang = speechLang;
        u.rate = SPEECH_RATES[settings.rateIndex] ?? 1;
        const voices = synth.getVoices?.() ?? [];
        const target = speechLang.toLowerCase();
        const voice =
          voices.find((v) => v.lang.replace("_", "-").toLowerCase() === target) ??
          voices.find((v) => v.lang.replace("_", "-").toLowerCase().startsWith(target.slice(0, 2)));
        if (voice) u.voice = voice;
        // Chrome は cancel() の直後に speak() すると無視されることがあるので少し待つ
        speakTimer.current = window.setTimeout(() => {
          speakTimer.current = null;
          synth.speak(u);
        }, 40);
      } catch {
        /* 音が出せない環境では無視 */
      }
    },
    [settings.rateIndex],
  );
  const stopSpeech = useCallback(() => {
    if (speakTimer.current !== null) {
      window.clearTimeout(speakTimer.current);
      speakTimer.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* 音が出せない環境では無視 */
      }
    }
  }, []);

  // 出題画面を離れたら、読み上げとマイク入力を止める（ホームに戻っても話し続けない）
  useEffect(() => () => {
    if (speakTimer.current !== null) window.clearTimeout(speakTimer.current);
    recognitionRef.current?.stop();
    stopSpeech();
  }, [stopSpeech]);

  /** 英単語は英語の見出し語を英語音声で、それ以外は答えを日本語音声で読む */
  const speakAnswer = useCallback(() => {
    if (!problem) return;
    const target = speechTarget(quiz.book.subject, problem.item.prompt, problem.answer);
    speak(target.text, target.lang);
  }, [problem, quiz.book.subject, speak]);

  /** マイクで答える（音声認識。対応していない端末では案内だけ） */
  const toggleDictation = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => RecognitionLike;
      webkitSpeechRecognition?: new () => RecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setMicNote("この端末は音声入力に対応していません");
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let text = "";
      for (let i = e.resultIndex; i < e.results.length; i++) text += e.results[i][0].transcript;
      setTypedValue(text.trim());
    };
    rec.onerror = (e) => {
      setListening(false);
      switch (e?.error) {
        case "not-allowed":
        case "service-not-allowed":
          setMicNote("マイクが許可されていません。ブラウザーの設定でこのサイトのマイクを許可してください");
          break;
        case "audio-capture":
          setMicNote("マイクが見つかりません。マイクの接続を確認してください");
          break;
        case "network":
          setMicNote("音声入力を使えませんでした。通信状態を確認してもう一度どうぞ");
          break;
        case "no-speech":
        case "aborted":
          setMicNote("聞き取れませんでした。もう一度どうぞ");
          break;
        default:
          setMicNote("音声入力を開始できませんでした。もう一度どうぞ");
      }
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    try {
      rec.start();
      setListening(true);
      setMicNote("");
    } catch {
      setMicNote("音声入力を開始できません");
    }
  };

  // 答えが出たら自動で読む（設定がオンのときだけ）。
  // 判定・答え表示が「いまの問題」に対するものか確認してから読む。
  // 前問の判定状態が残ったまま次の問題の答えを先読みしないようにする。
  useEffect(() => {
    if (!settings.autoSpeak || !problem) return;
    const answeredNow = phase.kind === "feedback" && phase.forKey === problemKey;
    const revealedNow = problem.mode === "writing" && revealedFor === problemKey;
    if (answeredNow || revealedNow) {
      speakAnswer();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, revealedFor, problemKey, settings.autoSpeak]);

  useEffect(() => {
    // 前の問題の読み上げが残ったまま次の問題に進まないようにする
    stopSpeech();
    setPhase({ kind: "answering" });
    setTypedValue("");
    setSelfScore(null);
    setRevealedFor(null);
    setMicNote("");
    recognitionRef.current?.stop();
    setListening(false);
    startRef.current = Date.now();
    if (problem?.mode === "typed") {
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [problemKey, stopSpeech]);

  useEffect(() => {
    if (!quiz.timer) return;
    timerEndRef.current = Date.now() + quiz.timer.workMin * 60_000;
    setTimerPhase("work");
    setTimerRemaining(quiz.timer.workMin * 60_000);
    setCompletedWork(0);
    setTimerExpiredPending(false);
  }, [quiz.timer]);

  useEffect(() => {
    if (!quiz.timer) return;
    const onVisibility = () => {
      if (document.hidden) {
        if (hiddenAtRef.current === null) hiddenAtRef.current = Date.now();
        return;
      }
      if (hiddenAtRef.current !== null) {
        timerEndRef.current += Date.now() - hiddenAtRef.current;
        hiddenAtRef.current = null;
        setTimerRemaining(Math.max(0, timerEndRef.current - Date.now()));
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [quiz.timer]);

  useEffect(() => {
    const timer = quiz.timer;
    if (!timer) return;
    const tick = () => {
      const left = Math.max(0, timerEndRef.current - Date.now());
      setTimerRemaining(left);
      if (left > 0) return;
      if (timerPhase === "work") {
        if (!timerExpiredPending) setTimerExpiredPending(true);
        return;
      }
      if (timerPhase === "break" || timerPhase === "long-break") {
        setTimerPhase("work");
        setTimerExpiredPending(false);
        const ms = timer.workMin * 60_000;
        timerEndRef.current = Date.now() + ms;
        setTimerRemaining(ms);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [quiz.timer, timerPhase, completedWork, timerExpiredPending]);

  const enterBreak = useCallback(() => {
    const timer = quiz.timer;
    if (!timer) return;
    if (timerPhase === "work") {
        const nextCount = completedWork + 1;
        setCompletedWork(nextCount);
        const phase = nextCount % 4 === 0 ? "long-break" : "break";
        setTimerPhase(phase);
        const ms = (phase === "long-break" ? timer.longBreakMin : timer.breakMin) * 60_000;
        timerEndRef.current = Date.now() + ms;
        setTimerRemaining(ms);
    }
    setTimerExpiredPending(false);
  }, [quiz.timer, timerPhase, completedWork]);

  const subject = quiz.book.subject;

  const choices = useMemo(() => {
    if (!problem || problem.mode !== "choice") return [];
    // 数学は問題を作ったときに正解と誤りの選択肢が決まっている（種から再現できる。6.4）
    if (problem.item.gen && problem.choices) return problem.choices;
    // 向きに合わせた問い・正解・候補を使う（設計書 6.1 の日→英は英語の見出し語から選ぶ）
    // 選択肢の数は教材の設定・セット開始時の選択に従う（未設定は bookChoiceCount の既定値）
    const count = quiz.choiceCount ?? bookChoiceCount(quiz.book);
    return buildProblemChoices(
      {
        answer: problem.answer,
        choices: problem.choices,
        distractors: problem.distractors,
      },
      problem.answerPool,
      Math.random,
      count,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problem?.item.id, problem?.mode, problem?.answer, problem?.seed, problem?.index, quiz.choiceCount]);

  // 前の問題の判定が残っている間は「未回答」として扱う（次の問題の答えを先読みしない）
  const fb = phase.kind === "feedback" && phase.forKey === problemKey ? phase : null;
  const answered = fb !== null;

  // 解答したら、入力中のマイクはすぐ止める（判定画面で聞き続けない）
  useEffect(() => {
    if (!answered) return;
    recognitionRef.current?.stop();
    setListening(false);
  }, [answered]);

  // ── 解答処理 ──
  function judge(raw: string) {
    if (!problem) return;
    const ms = Math.min(60_000, Date.now() - startRef.current);
    const tooFast = ms < 1200;
    let correct = false;
    if (problem.mode === "choice") {
      // 数学の選択肢はラベル無しの値（"3"）で、problem.answer は "x = 3"。判定は choiceAnswer を使う
      correct = raw === (problem.choiceAnswer ?? problem.answer);
    } else if (problem.mode === "typed") {
      if (problem.value !== undefined && Number.isFinite(problem.value)) {
        // 数学（6.4）：分数・小数の同値を許す
        const a = parseNumberLoose(raw);
        correct = a !== null && Math.abs(a - problem.value) <= 1e-6 * Math.max(1, Math.abs(problem.value));
      } else if (subject === "english") correct = normalizeWord(raw) === normalizeWord(problem.answer);
      else if (subject === "kanji" && quiz.dir === "rev") correct = normalizeReading(raw) === normalizeReading(problem.answer);
      else {
        const a = parseNumberLoose(raw);
        const b = parseNumberLoose(problem.answer);
        correct = a !== null && b !== null ? Math.abs(a - b) < 1e-9 : raw.trim() === problem.answer;
      }
    } else {
      // 書き込み型は自己採点。ここでは入力値は使わない
      correct = raw === "ok";
    }
    if (tooFast && problem.mode !== "writing") {
      setPhase({ kind: "feedback", forKey: problemKey, correct, chosen: raw, expected: problem.answer, tooFast: true, mode: problem.mode });
      // 1.2秒未満は端末でも記録しない（設計書 5.7）。日次の discarded だけ数える
      onSubmit(correct, ms, false, false, true);
      return;
    }
    setPhase({ kind: "feedback", forKey: problemKey, correct, chosen: raw, expected: problem.answer, tooFast: false, mode: problem.mode });
    onSubmit(correct, ms);
  }

  function submitChoice(c: string) {
    if (answered) return;
    judge(c);
  }

  function submitTyped() {
    if (answered || typedValue.trim() === "") return;
    judge(typedValue);
  }

  function submitWriting(v: "ok" | "triangle" | "ng") {
    if (answered) return;
    setSelfScore(v);
    const ms = Math.min(60_000, Date.now() - startRef.current);
    const correct = v === "ok";
    // 書き込み型は時間を評価に使わない（設計書 5.8）
    setPhase({ kind: "feedback", forKey: problemKey, correct, chosen: v, expected: problem!.answer, tooFast: false, mode: "writing" });
    onSubmit(correct, ms, v === "triangle");
  }

  /** 4.2「飛ばす」: 正解を見て次へ。誤答として記録するが、再出題はしない（5.4） */
  function skip() {
    if (answered) return;
    const ms = Math.min(60_000, Date.now() - startRef.current);
    setPhase({ kind: "feedback", forKey: problemKey, correct: false, chosen: "skip", expected: problem!.answer, tooFast: false, mode: problem!.mode });
    onSubmit(false, ms, false, true);
  }

  // キーボード操作（1〜6、Enter、Space）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (!problem) return;
      // 設定シートを開いている間は、設定内の入力や Escape で問題を進めない。
      // Escape で閉じる瞬間は Dialog 側の onOpenChange(false) が先に走り props が false に
      // なり得るため、DOM の開いているダイアログも見る
      const targetInDialog = e.target instanceof Element && !!e.target.closest('[role="dialog"]');
      if (settingsOpen || targetInDialog || document.querySelector('[role="dialog"][data-state="open"]')) return;
      // IME の変換確定の Enter では解答しない
      if (e.isComposing || e.keyCode === 229) return;
      const inInput = e.target instanceof HTMLInputElement;
      if (answered) {
        // 判定後は「次へ」をどのキーでも進める。修飾キー単体・Tab・ブラウザー
        // ショートカット（Ctrl/Alt/Meta 併用）だけは邪魔しない。
        const modifierOnly = ["Shift", "Control", "Alt", "Meta", "CapsLock", "Dead", "Unidentified"];
        if (
          e.key === "Tab" ||
          modifierOnly.includes(e.key) ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          e.isComposing
        ) {
          return;
        }
        e.preventDefault();
        // 設定「キーボードで読み上げ」: Space は読み上げだけ。次へ進むのは Enter 等
        if (e.key === " " && settings.keyboardSpeak) {
          speakAnswer();
          return;
        }
        if (timerExpiredPending && quiz.timer) {
          const nextCount = completedWork + 1;
          setCompletedWork(nextCount);
          const phase = nextCount % 4 === 0 ? "long-break" : "break";
          setTimerPhase(phase);
          const ms = (phase === "long-break" ? quiz.timer.longBreakMin : quiz.timer.breakMin) * 60_000;
          timerEndRef.current = Date.now() + ms;
          setTimerRemaining(ms);
          setTimerExpiredPending(false);
        }
        onNext();
        return;
      }
      if (problem.mode === "writing" && !revealed && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        setRevealedFor(problemKey);
        return;
      }
      if (problem.mode === "writing" && revealed) {
        const writingScore = { "1": "ok", "2": "triangle", "3": "ng" } as const;
        const score = writingScore[e.key as "1" | "2" | "3"];
        if (score) {
          e.preventDefault();
          submitWriting(score);
        }
        return;
      }
      if (problem.mode === "typed" && e.key === "Enter") {
        e.preventDefault();
        submitTyped();
        return;
      }
      if (problem.mode === "choice" && !inInput) {
        const n = Number(e.key);
        if (n >= 1 && n <= choices.length) {
          e.preventDefault();
          submitChoice(choices[n - 1]);
        }
      }
    };
    // capture で先に見る。設定シートの Escape は Radix が bubble 側で閉じるため、
    // bubble だと閉じた直後の状態を見てしまい、同じ Escape で問題が進む
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [choices, answered, revealed, problemKey, settings.keyboardSpeak, settingsOpen, timerExpiredPending, completedWork, quiz.timer, onNext, typedValue]);

  if (!problem) {
    return (
      <div className="page page-narrow">
        <div className="empty">
          <p>出題できる問題がありませんでした。</p>
          <button className="btn" onClick={onSuspend}>ホームへ戻る</button>
        </div>
      </div>
    );
  }

  const progress = quiz.session.progress;
  // 連打（1.2秒未満）は記録しない（5.7）ので、進捗の分母・セル位置からも外す
  const countedRecords = quiz.records.filter((r) => !r.tooFast);
  const counted = countedRecords.length;
  const endless = !!quiz.endless;
  const timed = !!quiz.timer;
  const total = endless || timed ? counted + 1 : Math.max(progress.total, counted + 1);
  const cells = endless || timed
    ? []
    : Array.from({ length: total }, (_, i) => {
        const rec = countedRecords[i];
        if (!rec) return i === counted ? "now" : "";
        if (rec.retry) return rec.correct ? "done" : "retry";
        return rec.correct ? "done" : "miss";
      });

  const promptParts = splitPrompt(problem.prompt);
  const promptFont = responsiveFont(Q_SIZES[settings.qSize] ?? 26, settings.scale);
  const answerFont = responsiveFont(A_SIZES[settings.aSize] ?? 34, settings.scale);
  // 数学は計算用の手書きメモを出せる（6.4）。置き方が「自動」のとき、広い画面では右に並べる
  const isMath = problem.seed !== undefined;
  const showScratch = isMath && settings.showCanvas;
  const wide = typeof window !== "undefined" && window.matchMedia?.("(min-width: 900px)").matches;
  const position = settings.canvasPosition === "auto" ? (isMath && wide ? "right" : "overlay") : settings.canvasPosition;
  const sideClass = (problem.mode === "writing" || showScratch) && position !== "overlay" ? ` side-${position}` : "";
  const isLast = !endless && quiz.session.servedCount >= total && quiz.session.pendingRetries === 0;
  const dirText = problem.label ?? dirLabel(subject, quiz.dir);
  const dirShort = dirText === "問題 → 答え" ? "一問一答" : dirText.replace(/\s*→\s*/g, "");
  const nextAction = () => {
    if (timerExpiredPending) {
      enterBreak();
      onNext();
    } else {
      onNext();
    }
  };
  const finishAction = () => {
    // 最終問題まで答えたら、作業時間が満了していてもセットは終わり。結果を出す
    onFinish();
  };

  if (quiz.timer && timerPhase !== "work") {
    const seconds = Math.ceil(timerRemaining / 1000);
    const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
    const ss = String(seconds % 60).padStart(2, "0");
    return (
      <div className="page page-narrow">
        <div className="panel" style={{ marginTop: 40, textAlign: "center", padding: 28 }}>
          <div className="kicker">{timerPhase === "long-break" ? "長い休憩" : "休憩"}</div>
          <h1 className="num" style={{ fontSize: 64, margin: "12px 0" }}>{mm}:{ss}</h1>
          <p className="lede">休憩中は出題を止めています。準備ができたら続けられます。</p>
          <div style={{ display: "flex", justifyContent: "center", gap: 10, marginTop: 18 }}>
            <button className="btn ghost" onClick={() => {
              setTimerPhase("work");
              setTimerExpiredPending(false);
              timerEndRef.current = Date.now() + quiz.timer!.workMin * 60_000;
              setTimerRemaining(quiz.timer!.workMin * 60_000);
            }}>休憩を飛ばす</button>
            <button className="btn" onClick={onFinish}>タイマー学習を終了</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`page quiz-shell ${fb ? "has-feedback" : ""}`}>
      {/* 出題中に出すのは進捗・問題・答える場所の3つだけ（DESIGN.md §6） */}
      <div className="quiz-top">
        <div className="quiz-top-main">
          <div className="quiz-meta">
            <span className="quiz-dir">
              {/* 320px では「読み → 書き」が「書／き」で折り返すため、矢印を省いた表記に切り替える */}
              <span className="quiz-dir-full"><DirLabel text={dirText} /></span>
              <span className="quiz-dir-compact">{dirShort}</span>
              {problem.retry && <span className="chip retry">復習</span>}
            </span>
            <span className="quiz-count num">
              {endless || timed ? `${counted + 1}問` : `${Math.min(counted + 1, total)}/${total}`}
            </span>
            {quiz.timer && (
              <span className="chip num" aria-label="タイマー学習の残り時間">
                {String(Math.floor(Math.ceil(timerRemaining / 1000) / 60)).padStart(2, "0")}:
                {String(Math.ceil(timerRemaining / 1000) % 60).padStart(2, "0")}
              </span>
            )}
            <button
              className={`quiz-star${starred ? " on" : ""}`}
              aria-pressed={starred}
              aria-label={starred ? "要復習から外す" : "要復習に登録"}
              onClick={onToggleStar}
              title={starred ? "要復習から外す" : "要復習に登録"}
            >
              <IconStar size={16} />
              <span>要復習</span>
            </button>
          </div>
          {endless || timed ? (
            <div className="progress-bar is-endless" aria-label={`${counted + 1}問目`}>
              <span className="pcell now" />
            </div>
          ) : (
            <div className="progress-bar" aria-label={`${counted + 1}問目 / ${total}問`}>
              {cells.map((c, i) => (
                <span key={i} className={`pcell ${c}`} />
              ))}
            </div>
          )}
        </div>
        {endless && (
          <button className="btn-link small quiz-finish" onClick={onFinish}>
            終了
          </button>
        )}
        {/* PC は出題中に左バーを隠すので、設定（読み上げ・表示）への入口をここに残す */}
        <button className="icon-btn quiz-settings" aria-label="設定" title="設定" onClick={onOpenSettings}>
          <IconSettings size={20} />
        </button>
        <button className="icon-btn quiz-close" aria-label="ホームへ戻る" title="ホームへ戻る" onClick={onSuspend}>
          <IconX size={20} />
        </button>
      </div>

      <div className={`quiz-body${sideClass}${isMath && showScratch ? " has-scratch" : ""}`}>
      <div className="prompt-block" key={`${problem.item.id}:${problem.index}:${problem.seed}`}>
        <h2
          className="prompt"
          aria-live="polite"
          style={{ fontSize: promptFont }}
        >
          {problem.mode === "writing" ? (
            <>
              {problem.item.sentence && (
                <span className="prompt-sentence">{problem.item.sentence}</span>
              )}
              <span className="blank">{problem.prompt}</span>
            </>
          ) : (
            promptParts.main
          )}
        </h2>
        {problem.mode === "writing" && (
          <div className={`answer-slot${revealed || fb ? " is-open" : ""}`}>
            {revealed || fb ? (
              <div className="answer-reveal" style={{ fontSize: answerFont }}>
                {problem.answer}
                {problem.item.reading && problem.item.reading !== problem.answer ? `（${problem.item.reading}）` : ""}
                {settings.speakButton && (
                  <button className="speak-btn" onClick={speakAnswer} aria-label="答えを読み上げる">
                    <IconVolume size={18} />
                  </button>
                )}
              </div>
            ) : (
              <div className="answer-placeholder">書けたら「正解を見る」で答え合わせ</div>
            )}
          </div>
        )}
      </div>

      {/* ── 選択式 ── */}
      {problem.mode === "choice" && (
        <div
          className={`choices ${fb ? "resolved" : ""}`}
          role="group"
          aria-label="選択肢"
          style={{ "--choice-scale": String(CHOICE_SCALES[settings.cSize] ?? 1) } as CSSProperties}
        >
          {choices.map((c, i) => {
            const chosen = fb ? fb.chosen : null;
            const expectedChoice = problem.choiceAnswer ?? problem.answer;
            const cls =
              fb
                ? c === expectedChoice
                  ? "correct"
                  : c === chosen
                    ? "wrong"
                    : "dim"
                : "";
            return (
              <button key={c + i} className={`choice ${cls}`} onClick={() => submitChoice(c)} disabled={answered}>
                <span className="key">{i + 1}</span>
                <span>{c}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* ── 入力式 ── */}
      {problem.mode === "typed" && (
        <div className="typed-row">
          <input
            ref={inputRef}
            className="typed-input"
            value={typedValue}
            onChange={(e) => setTypedValue(e.target.value)}
            disabled={answered}
            aria-label="答えを入力"
            placeholder={problem.value !== undefined ? "整数・小数・分数（例 3/4）" : "答え"}
            inputMode={problem.value !== undefined ? "text" : undefined}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          {settings.dictation && (
            <button
              className={`btn ghost mic-btn${listening ? " on" : ""}`}
              onClick={toggleDictation}
              disabled={answered}
              aria-pressed={listening}
              aria-label={listening ? "聞き取りを止める" : "マイクで答える"}
              title="マイクで答える"
            >
              <IconMic size={20} />
            </button>
          )}
          <button className="btn" onClick={submitTyped} disabled={answered || typedValue.trim() === ""}>
            答える
          </button>
        </div>
      )}
      {micNote && <p className="tiny muted mic-note">{micNote}</p>}

      {/* ── 計算メモ（数学。採点しない） ── */}
      {showScratch && <ScratchPad resetKey={`${problem.item.id}:${problem.index}:${problem.seed}`} />}

      {/* ── 書き込み型（自己採点） ── */}
      {problem.mode === "writing" && (
        <WritingPad
          disabled={answered}
          value={selfScore}
          revealed={revealed}
          showCanvas={settings.showCanvas}
          resetKey={`${problem.item.id}:${problem.index}`}
          onReveal={() => setRevealedFor(problemKey)}
          onScore={submitWriting}
        />
      )}
      </div>

      {/* ── 判定 ── */}
      {fb && (
        <div className={`verdict ${fb.chosen === "skip" ? "skipped" : fb.correct ? "ok" : "ng"}`} role="status">
          <div className="verdict-top">
            <span className="stamp">{fb.chosen === "skip" ? "—" : fb.correct ? "○" : "×"}</span>
            <b className="verdict-title">
              {fb.chosen === "skip" ? "答えを確認しましょう" : fb.correct ? "正解！" : "おしい"}
            </b>
          </div>
          <div className="verdict-rows">
            {(problem.mode !== "writing" || fb.chosen === "skip") && (problem.mode !== "choice" || !fb.correct) && (
              <div className="verdict-row">
                <span className="vlabel">正解</span>
                <span className="ans" style={{ fontSize: answerFont }}>{problem.answer}</span>
                {settings.speakButton && (
                  <button className="speak-btn" onClick={speakAnswer} aria-label="答えを読み上げる">
                    <IconVolume size={18} />
                  </button>
                )}
              </div>
            )}
            {problem.mode !== "writing" && !fb.correct && fb.chosen && fb.chosen !== "skip" && (
              <div className="verdict-row">
                <span className="vlabel">あなたの答え</span>
                <span className="your">{fb.chosen}</span>
              </div>
            )}
            {problem.item.explanation && problem.mode !== "writing" && (
              <div className="verdict-row">
                <span className="vlabel">{quiz.book.subject === "english" ? "意味" : "説明"}</span>
                <span className="note">{problem.item.explanation}</span>
              </div>
            )}
            {problem.item.sentence && problem.mode !== "writing" && (
              <div className="verdict-row">
                <span className="vlabel">例文</span>
                <span className="note">{problem.item.sentence}</span>
              </div>
            )}
          </div>
          <p className="note verdict-note">
            {fb.chosen === "skip"
              ? "飛ばしました（誤答として記録。再出題はしません）"
              : fb.correct
                ? "正解として記録しました"
                : fb.chosen === "triangle"
                  ? "あやふや（誤答0.5として記録）"
                  : fb.chosen === "ng"
                    ? "書けなかった（誤答として記録）"
                    : "誤答として記録しました"}
            {fb.tooFast && "　※1.2秒未満だったので、記録に残していません"}
            {problem.retry && "　復習の問題でした"}
          </p>
          <button className="btn primary block" onClick={isLast ? finishAction : nextAction}>
            {isLast ? "結果を見る" : "次へ"}
          </button>
        </div>
      )}

      {!fb && (
        <div className="quiz-foot">
          <button className="btn-link small" onClick={skip}>
            わからない
          </button>
        </div>
      )}
    </div>
  );
}

function splitPrompt(prompt: string): { main: string; sentence: string | null; reading: string | null } {
  // 漢字データは prompt=読み, sentence=例文（〔　〕入り）
  if (prompt.includes("〔　〕") || (!prompt.includes("|") && prompt.length < 24)) {
    return { main: prompt, sentence: null, reading: null };
  }
  if (prompt.includes("｜")) {
    const [reading, sentence] = prompt.split("｜");
    return { main: reading, sentence, reading };
  }
  return { main: prompt, sentence: null, reading: null };
}

function WritingPad({
  disabled,
  value,
  revealed,
  showCanvas,
  resetKey,
  onReveal,
  onScore,
}: {
  disabled: boolean;
  value: "ok" | "triangle" | "ng" | null;
  revealed: boolean;
  showCanvas: boolean;
  resetKey: string;
  onReveal: () => void;
  onScore: (v: "ok" | "triangle" | "ng") => void;
}) {
  const canvas = useRef<HandCanvasHandle | null>(null);
  return (
    <div className="write-pad">
      {showCanvas && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12, marginTop: 18 }}>
          <HandCanvas
            ref={canvas}
            className={`write-canvas${value || disabled ? " is-scored" : ""}`}
            variant="kanji"
            ariaLabel="手書きキャンバス"
            disabled={disabled}
            resetKey={resetKey}
          />
        </div>
      )}
      {!revealed ? (
        <div className="write-actions">
          {showCanvas && <button className="btn ghost write-clear" disabled={disabled} onClick={() => canvas.current?.clear()}>消す</button>}
          <button className="btn primary write-reveal" disabled={disabled} onClick={onReveal}>正解を見る</button>
        </div>
      ) : disabled ? null : (
        <div className="write-actions is-scoring">
          {showCanvas && <button className="btn ghost write-clear" disabled={disabled} onClick={() => canvas.current?.clear()}>消す</button>}
          <button className={`btn write-score ng ${value === "ng" ? "on" : "ghost"}`} disabled={disabled} onClick={() => onScore("ng")} aria-label="× 書けない">× 書けない</button>
          <button className={`btn write-score mid ${value === "triangle" ? "on" : "ghost"}`} disabled={disabled} onClick={() => onScore("triangle")} aria-label="△ あやふや">△ あやふや</button>
          <button className={`btn write-score ok ${value === "ok" ? "on" : "ghost"}`} disabled={disabled} onClick={() => onScore("ok")} aria-label="○ 書けた">○ 書けた</button>
        </div>
      )}
    </div>
  );
}

/** 計算用のメモ（数学・6.4）。採点には使わない。問題が変わると白紙に戻る */
function ScratchPad({ resetKey }: { resetKey: string }) {
  const canvas = useRef<HandCanvasHandle | null>(null);
  return (
    <div className="write-pad scratch-pad">
      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 8, marginTop: 14 }}>
        <div className="scratch-head">
          <span className="label">計算メモ</span>
          <button className="btn-link small" onClick={() => canvas.current?.clear()}>
            消す
          </button>
        </div>
        <HandCanvas ref={canvas} className="scratch-canvas" variant="memo" ariaLabel="計算用の手書きメモ（採点しません）" disabled={false} resetKey={resetKey} />
      </div>
    </div>
  );
}
