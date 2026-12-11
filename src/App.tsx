import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppData, AnswerEvent, Book, DailyLog, Direction, Notice, ProgressEntry, UserInfo } from "./lib/types";
import {
  adoptUser,
  bumpDaily,
  enqueue,
  getProgress,
  loadData,
  mergeServerDaily,
  saveData,
  saveSession,
  setProgress,
  clearLocalData,
} from "./lib/store";
import { api, ApiError } from "./lib/api";
import { loadBooks } from "./lib/books";
import { useChime, useInterval } from "./lib/hooks";
import { applyTheme, loadTheme, saveTheme, watchTheme, type ThemeMode } from "./lib/theme";
import { SetSession } from "./engine/session";
import { toEngineState } from "./lib/quiz";
import { QuizState } from "./lib/quizTypes";
import { HomeView } from "./views/HomeView";
import { SetupView } from "./views/SetupView";
import { QuizView } from "./views/QuizView";
import { ResultView } from "./views/ResultView";
import { ProgressView } from "./views/ProgressView";
import { DevicesView } from "./views/DevicesView";
import { LoginView } from "./views/LoginView";
import { TeacherView } from "./views/TeacherView";
import { RankingView } from "./views/RankingView";
import { IconChart, IconDevices, IconHome, IconSettings, IconTrophy, IconUser, IconX } from "./components/Icons";

export type RouteName =
  | "home"
  | "setup"
  | "quiz"
  | "result"
  | "progress"
  | "devices"
  | "login"
  | "teacher"
  | "ranking";

export interface Route {
  name: RouteName;
  bookId?: string;
}

export function App() {
  const [route, setRoute] = useState<Route>({ name: "home" });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [books, setBooks] = useState<Book[]>([]);
  const [data, setData] = useState<AppData>(() => loadData());
  const [user, setUser] = useState<UserInfo | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [online, setOnline] = useState(true);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);
  const [booting, setBooting] = useState(true);
  const [quiz, setQuiz] = useState<QuizState | null>(null);
  // 5問ごとの送信の合図（setState で flush の effect を回す）
  const [flushSignal, setFlushSignal] = useState(0);
  const answeredSinceFlush = useRef(0);
  const [result, setResult] = useState<{ records: QuizState["records"]; bookTitle: string; size: number; bookId: string; itemIds?: string[] } | null>(null);
  // 画面テーマ。自動（端末の設定）／ダーク／ライトの3択。既定は自動。端末に保存し、切替は即反映
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  useEffect(() => {
    applyTheme(theme);
    saveTheme(theme);
    // 自動のときだけ、端末側のダーク設定が変わったら追従する
    return watchTheme(theme, () => {
      applyTheme(theme);
    });
  }, [theme]);
  const chime = useChime(data.settings.sound);

  const showToast = useCallback((text: string, err = false) => {
    setToast({ text, err });
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const mutate = useCallback((fn: (d: AppData) => void, immediate = false) => {
    setData((prev) => {
      const next: AppData = {
        ...prev,
        progress: { ...prev.progress },
        daily: { ...prev.daily },
        queue: [...prev.queue],
        settings: { ...prev.settings },
      };
      fn(next);
      saveData(next, immediate);
      return next;
    });
  }, []);

  const boot = useCallback(async () => {
    try {
      const res = await api.bootstrap();
      setUser(res.user);
      setNotices(res.notices ?? []);
      setOnline(true);
      // 取り込んだ教材（D1にだけある本）は、端末の静的データに無いので取りに行く（M1/M2）
      const known = await loadBooks();
      const extras = (res.books ?? []).filter((b) => !known.some((k) => k.id === b.id));
      if (extras.length > 0) {
        const fetched = await Promise.all(
          extras.map((b) => api.book(b.id).then((r) => r.book).catch(() => null)),
        );
        const merge = fetched.filter((b): b is Book => b !== null);
        if (merge.length > 0) setBooks((prev) => [...merge, ...prev.filter((p) => !merge.some((m) => m.id === p.id))]);
      }
      // 設計書 8.5: 前回と違う利用者なら、前の人の端末内データは送らずに捨てる
      if (res.user) {
        mutate((d) => {
          if (adoptUser(d, res.user!.id)) {
            showToast("前に使った人の端末内データを消しました。", false);
          }
        }, true);
      }
      if (res.progress && res.progress.length > 0) {
        mutate((d) => {
          for (const p of res.progress!) {
            const [asked, correct, err, lastAsked, lastWrong, lastOkDay, okDays, msEma, streak, level, errSeed] = p.v;
            const state: ProgressEntry = {
              asked: Number(asked),
              correct: Number(correct),
              err: Number(err),
              lastAsked: lastAsked === null ? null : Number(lastAsked),
              lastWrong: lastWrong === null ? null : Number(lastWrong),
              lastOkDay: lastOkDay === null ? null : String(lastOkDay),
              okDays: Number(okDays),
              msEma: msEma === null ? null : Number(msEma),
              streak: Number(streak),
              level: Math.min(3, Math.max(0, Number(level))) as ProgressEntry["level"],
              errSeed: errSeed === null ? null : Number(errSeed),
            };
            const cur = d.progress[p.k];
            // 複数端末の加算に負けないよう、回数の多い側を採用
            if (!cur || state.asked > cur.asked) d.progress[p.k] = state;
          }
        });
      }
      if (res.daily && res.daily.length > 0) {
        mutate((d) => mergeServerDaily(d, res.daily!), true);
      }
    } catch {
      setOnline(false);
    }
  }, [mutate]);

  // 起動
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const loaded = await loadBooks();
        if (!cancelled) setBooks(loaded);
      } catch (e) {
        showToast((e as Error).message, true);
      }
      if (cancelled) return;
      const stale = data.activeSession && Date.now() - data.activeSession.savedAt > 86_400_000;
      if (stale) mutate((d) => (d.activeSession = null), true);
      setBooting(false);
      void boot();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 送信キュー
  const flushing = useRef(false);
  const flush = useCallback(async () => {
    if (flushing.current) return;
    const events = data.queue;
    if (events.length === 0) return;
    flushing.current = true;
    try {
      await api.sync(events);
      const ids = new Set(events.map((e) => e.eventId));
      mutate((d) => {
        d.queue = d.queue.filter((e) => !ids.has(e.eventId));
      }, true);
      setOnline(true);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setUser(null);
      setOnline(false);
    } finally {
      flushing.current = false;
    }
  }, [data.queue, mutate]);

  // 8.3: 画面を閉じるとき（タブを隠すとき）は keepalive で送る。
  // 端末側のキューは消さず、応答が返らない前提でそのまま残す。
  const flushKeepalive = useCallback(() => {
    if (data.queue.length === 0) return;
    void api.sync(data.queue, { keepalive: true }).catch(() => undefined);
  }, [data.queue]);

  useInterval(() => void flush(), 20_000);

  // 5問ごとの送信の合図
  useEffect(() => {
    if (flushSignal === 0) return;
    void flush();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flushSignal]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushKeepalive();
    };
    window.addEventListener("pagehide", flushKeepalive);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flushKeepalive);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [flushKeepalive]);

  useEffect(() => {
    const on = () => void flush();
    window.addEventListener("online", on);
    const t = window.setInterval(() => setOnline(navigator.onLine), 5000);
    return () => {
      window.removeEventListener("online", on);
      window.clearInterval(t);
    };
  }, [flush]);

  // ── セット開始 ──
  const startSet = useCallback(
    (bookId: string, size: number, dir: Direction, typedEnabled: boolean, itemIds?: string[]) => {
      const book = books.find((b) => b.id === bookId);
      if (!book) return;
      const now = Date.now();
      // 範囲・苦手で絞られていれば、その項目だけを候補にする（監査6回目・高1）
      const allowed = itemIds && itemIds.length > 0 ? new Set(itemIds) : null;
      const pool = allowed ? book.items.filter((it) => allowed.has(String(it.no))) : book.items;
      if (pool.length === 0) return;
      const candidates = pool.map((it) => ({
        item: {
          id: String(it.no),
          prompt: it.prompt,
          answer: it.answer,
          distractors: it.distractors,
          sentence: it.sentence,
          // reading を省いた教材は、読み（prompt）をそのまま使う
          reading: it.reading ?? it.prompt,
        },
        state: toEngineState(getProgress(data, book.id, String(it.no), dir), String(it.no)),
      }));
      const session = new SetSession({ size, candidates, nowMs: now, typedEnabled, subject: book.subject, dir });
      mutate((d) => {
        d.lastBookId = book.id;
        d.settings.dir = dir;
        d.settings.typedEnabled = typedEnabled;
      });
      setQuiz({
        book,
        size,
        dir,
        typedEnabled,
        itemIds: allowed ? [...allowed] : undefined,
        session,
        current: session.next(),
        startedAt: now,
        records: [],
        servedIds: [],
      });
      setResult(null);
      setRoute({ name: "quiz" });
    },
    [books, data, mutate],
  );

  const resume = useCallback(() => {
    const s = data.activeSession;
    if (!s) return;
    const book = books.find((b) => b.id === s.bookId);
    if (!book) return;
    const allowedResume = s.itemIds && s.itemIds.length > 0 ? new Set(s.itemIds) : null;
    const poolResume = allowedResume ? book.items.filter((it) => allowedResume.has(String(it.no))) : book.items;
    const candidates = poolResume.map((it) => ({
      item: { id: String(it.no), prompt: it.prompt, answer: it.answer, distractors: it.distractors, sentence: it.sentence, reading: it.reading ?? it.prompt },
      state: toEngineState(getProgress(data, book.id, String(it.no), s.dir), String(it.no)),
    }));
    const session = new SetSession({ size: s.size, candidates, nowMs: Date.now(), typedEnabled: s.typedEnabled, subject: book.subject, dir: s.dir });
    session.restore({
      servedIds: s.servedIds,
      retries: s.retries,
      retryCount: s.retryCount,
      extended: s.extended,
      initialServed: s.records.filter((r) => !r.retry && !r.tooFast).length,
      current: s.current,
    });
    const current = session.next();
    if (!current) {
      mutate((d) => (d.activeSession = null), true);
      showToast("前回のセットは完了していました");
      return;
    }
    setQuiz({
      book,
      size: s.size,
      dir: s.dir,
      typedEnabled: s.typedEnabled,
      itemIds: s.itemIds,
      session,
      current,
      startedAt: Date.now(),
      records: s.records.map((r) => ({ ...r, no: Number(r.itemId) })),
      servedIds: s.servedIds,
    });
    setRoute({ name: "quiz" });
  }, [data, books, mutate, showToast]);

  // ── 解答 ──
  const submitAnswer = useCallback(
    (correct: boolean, ms: number, partial = false, skipped = false, tooFast = false) => {
      if (!quiz || !quiz.current) return;
      const problem = quiz.current;
      const state = toEngineState(getProgress(data, quiz.book.id, problem.item.id, quiz.dir), problem.item.id);
      // 設計書 5.7: 1.2秒未満は端末でも無効。学習状態・再出題・成績に入れず、
      // 日次の discarded だけ数える（サーバも同じ判定をする）
      if (tooFast && problem.mode !== "writing") {
        const ev: AnswerEvent = {
          eventId: crypto.randomUUID(),
          bookId: quiz.book.id,
          itemId: problem.item.id,
          dir: quiz.dir,
          mode: problem.mode,
          correct,
          ms,
          retry: problem.retry,
          clientAt: Date.now(),
        };
        mutate((d) => {
          bumpDaily(d, ev);
          enqueue(d, ev);
        });
        const rec = {
          itemId: problem.item.id,
          no: Number(problem.item.id),
          prompt: problem.prompt,
          answer: problem.answer,
          reading: problem.item.reading,
          mode: problem.mode,
          retry: problem.retry,
          correct,
          ms,
          tooFast: true,
        };
        setQuiz((q) => (q ? { ...q, records: [...q.records, rec] } : q));
        answeredSinceFlush.current += 1;
        if (answeredSinceFlush.current >= 5) {
          answeredSinceFlush.current = 0;
          setFlushSignal((n) => n + 1);
        }
        return;
      }
      const outcome = quiz.session.answer(problem, state, correct, ms, partial, skipped);
      const ev: AnswerEvent = {
        eventId: crypto.randomUUID(),
        bookId: quiz.book.id,
        itemId: problem.item.id,
        dir: quiz.dir,
        mode: problem.mode,
        correct,
        ms,
        retry: problem.retry,
        clientAt: Date.now(),
      };
      mutate((d) => {
        setProgress(d, quiz.book.id, problem.item.id, quiz.dir, outcome.nextState);
        bumpDaily(d, ev);
        enqueue(d, ev);
      });
      const rec = {
        itemId: problem.item.id,
        no: Number(problem.item.id),
        prompt: problem.prompt,
        answer: problem.answer,
        reading: problem.item.reading,
        mode: problem.mode,
        retry: problem.retry,
        correct,
        ms,
      };
      setQuiz((q) =>
        q ? { ...q, records: [...q.records, rec], servedIds: [...q.servedIds, problem.item.id] } : q,
      );
      // 8.3: 5問ごとにまとめて送る（残りはセット終了時と画面を閉じるとき）
      answeredSinceFlush.current += 1;
      if (answeredSinceFlush.current >= 5) {
        answeredSinceFlush.current = 0;
        setFlushSignal((n) => n + 1);
      }
    },
    [quiz, data, mutate],
  );

  const advance = useCallback(() => {
    setQuiz((q) => {
      if (!q) return q;
      const next = q.session.next();
      return { ...q, current: next, startedAt: Date.now() };
    });
  }, []);

  // セット終了
  useEffect(() => {
    if (route.name !== "quiz" || !quiz) return;
    if (quiz.current === null && quiz.records.length > 0) {
      setResult({ records: quiz.records, bookTitle: quiz.book.title, size: quiz.size, bookId: quiz.book.id, itemIds: quiz.itemIds });
      setRoute({ name: "result" });
      mutate((d) => (d.activeSession = null), true);
      answeredSinceFlush.current = 0;
      setFlushSignal((n) => n + 1);
      chime("clear");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiz?.current, route.name]);

  const suspend = useCallback(
    (quit = false) => {
      if (!quiz) {
        setRoute({ name: "home" });
        return;
      }
      if (quit || quiz.records.length === 0) {
        mutate((d) => (d.activeSession = null), true);
      } else {
        const snap = quiz.session.snapshot();
        mutate(
          (d) =>
            (d.activeSession = {
              bookId: quiz.book.id,
              size: quiz.size,
              itemIds: quiz.itemIds,
              dir: quiz.dir,
              typedEnabled: quiz.typedEnabled,
              savedAt: Date.now(),
              servedIds: snap.servedIds,
              // 中断時に表示していた問題（4.2 / V11）
              current: snap.current,
              retries: snap.retries,
              retryCount: snap.retryCount,
              extended: snap.extended,
              records: quiz.records.map((r) => ({
                itemId: r.itemId,
                mode: r.mode,
                retry: r.retry,
                correct: r.correct,
                ms: r.ms,
                prompt: r.prompt,
                answer: r.answer,
                tooFast: r.tooFast,
              })),
            }),
          true,
        );
      }
      setQuiz(null);
      setRoute({ name: "home" });
      answeredSinceFlush.current = 0;
      setFlushSignal((n) => n + 1);
    },
    [quiz, mutate],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      /* オフラインでも端末側は消す */
    }
    setUser(null);
    const fresh = clearLocalData();
    setData(fresh);
    saveData(fresh, true);
    showToast("ログアウトしました");
    setRoute({ name: "home" });
  }, [showToast]);

  const navigate = useCallback(
    (r: Route) => {
      if (route.name === "quiz" && r.name !== "quiz") {
        if (!window.confirm("学習中です。中断して移動しますか？（ここまでの解答は保存されます）")) return;
        suspend();
      }
      setRoute(r);
    },
    [route.name, suspend],
  );

  // 画面を移ったら先頭から見せる。セット設定を下までスクロールしたまま出題に入ると、
  // 問題文がヘッダーの裏に隠れる（デザイン監査の高1）
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.name]);

  const me = user;
  // 行き先は1つの配列にまとめる。PC はヘッダー下のナビ、スマホは下タブが同じ配列を描く
  const links = useMemo(
    () => [
      { id: "home" as const, label: "ホーム", icon: <IconHome /> },
      { id: "progress" as const, label: "記録", icon: <IconChart /> },
      { id: "ranking" as const, label: "ランキング", icon: <IconTrophy /> },
      { id: "devices" as const, label: "端末", icon: <IconDevices /> },
      ...(me?.role === "teacher" || me?.role === "admin"
        ? [{ id: "teacher" as const, label: "教員", icon: <IconUser /> }]
        : []),
    ],
    [me],
  );
  const nav = links.filter((n) => n.id !== "devices");
  const isCurrent = (id: string) =>
    route.name === id || (id === "home" && route.name === "setup");

  return (
    <div className="app">
      {/* ヘッダーは参照と同じ「タイトル＋名前／ログイン」だけ。タブ行は持たない */}
      <header className="topbar">
        <div className="topbar-head">
          <div className="topbar-title">
            <h1 className="app-title">テスト等練習サイト</h1>
            <div className="topbar-sub">
              {me ? (
                <span className="topbar-user">{me.name} さん</span>
              ) : (
                <button className="topbar-login" onClick={() => navigate({ name: "login" })}>
                  ログイン
                </button>
              )}
            </div>
          </div>
          <div className="topbar-icons">
            <button
              className="icon-btn icon-trophy"
              aria-label="ランキング"
              aria-current={route.name === "ranking" ? "page" : undefined}
              title="ランキング"
              onClick={() => navigate({ name: "ranking" })}
            >
              <IconTrophy />
            </button>
            <button
              className="icon-btn"
              aria-label="設定"
              aria-current={settingsOpen ? "page" : undefined}
              title="設定"
              onClick={() => setSettingsOpen(true)}
            >
              <IconSettings />
            </button>
          </div>
        </div>
        {/* PC では行き先をヘッダーの下に並べる。スマホは下タブが同じ配列を描く */}
        <nav className="desknav" aria-label="主要メニュー">
          {links.map((n) => (
            <button
              key={n.id}
              className={`desknav-link${n.id === "ranking" ? " desknav-trophy" : ""}`}
              aria-current={route.name === n.id ? "page" : undefined}
              onClick={() => navigate({ name: n.id })}
            >
              {n.label}
            </button>
          ))}
        </nav>
      </header>

      <main>
        {route.name === "home" && (
          <HomeView
            books={books}
            data={data}
            user={me}
            notices={notices}
            online={online}
            queueCount={data.queue.length}
            booting={booting}
            onOpenBook={(id) => navigate({ name: "setup", bookId: id })}
            onResume={resume}
            onNavigate={navigate}
            onDismissNotices={() => setNotices([])}
          />
        )}

        {route.name === "setup" && (
          <SetupView
            book={books.find((b) => b.id === route.bookId) ?? null}
            data={data}
            onStart={startSet}
            onBack={() => navigate({ name: "home" })}
          />
        )}

        {route.name === "quiz" && quiz && (
          <QuizView
            quiz={quiz}
            data={data}
            onSubmit={submitAnswer}
            onNext={advance}
            onSuspend={() => {
              if (window.confirm("中断してホームへ戻りますか？（続きから再開できます）")) suspend();
            }}
            onFinish={() => {
              setResult({ records: quiz.records, bookTitle: quiz.book.title, size: quiz.size, bookId: quiz.book.id, itemIds: quiz.itemIds });
              setRoute({ name: "result" });
              mutate((d) => (d.activeSession = null), true);
            }}
          />
        )}

        {route.name === "result" && result && (
          <ResultView
            result={result}
            onHome={() => {
              setQuiz(null);
              navigate({ name: "home" });
            }}
            onAgain={() => {
              const size = result.size;
              const book = books.find((b) => b.id === result.bookId);
              setQuiz(null);
              if (book) startSet(book.id, size, data.settings.dir, data.settings.typedEnabled, result.itemIds);
            }}
            onWeak={() => {
              setQuiz(null);
              navigate({ name: "progress" });
            }}
          />
        )}

        {route.name === "progress" && <ProgressView books={books} data={data} onOpenBook={(id) => navigate({ name: "setup", bookId: id })} />}

        {route.name === "devices" && (
          <DevicesView
            user={me}
            data={data}
            online={online}
            onClearLocal={() => {
              if (!window.confirm("この端末に保存した未送信の解答と学習中データを消します。よろしいですか？")) return;
              mutate((d) => {
                d.queue = [];
                d.activeSession = null;
              }, true);
              showToast("端末内のデータを消しました");
            }}
            onLogout={() => void logout()}
            onLogin={() => navigate({ name: "login" })}
            sound={data.settings.sound}
            onToggleSound={() => mutate((d) => (d.settings.sound = !d.settings.sound))}
          />
        )}

        {route.name === "login" && (
          <LoginView
            onSuccess={(u) => {
              setUser(u);
              void boot();
              setRoute({ name: "home" });
            }}
            onGuest={() => setRoute({ name: "home" })}
          />
        )}

        {route.name === "teacher" && <TeacherView />}

        {route.name === "ranking" && <RankingView online={online} user={me} localDaily={data.daily} />}
      </main>

      <footer className="footer">
        <span>テスト等練習サイト P1（設計書 第7版）</span>
        <span>{online ? "オンライン" : "オフライン（解答は端末に保存、復帰後に送信）"}</span>
        {data.queue.length > 0 && <span className="badge local">未送信 {data.queue.length}件</span>}
        <span style={{ marginLeft: "auto" }}>外部フォント・外部URLなし</span>
      </footer>

      {/* スマホだけの下タブ。参照には無いが、ヘッダーからタブを外したぶんの行き先をここに置く。
          学習中は出さない（判定帯の「次へ」と重なって押せなくなる） */}
      <nav className="tabbar" aria-label="主要メニュー" hidden={route.name === "quiz"}>
        {links.filter((n) => n.id !== "teacher").map((n) => (
          <button
            key={n.id}
            className={`tab${n.id === "ranking" ? " tab-trophy" : ""}`}
            aria-current={isCurrent(n.id) ? "page" : undefined}
            onClick={() => navigate({ name: n.id })}
          >
            {n.icon}
            <span>{n.label}</span>
          </button>
        ))}
        <button className="tab" aria-current={settingsOpen ? "page" : undefined} onClick={() => setSettingsOpen(true)}>
          <IconSettings />
          <span>設定</span>
        </button>
      </nav>

      {/* 設定シート。参照は右上の歯車から開くモーダル。ここも同じ形にする */}
      {settingsOpen && (
        <div className="sheet-backdrop" onClick={() => setSettingsOpen(false)}>
          <div
            className="sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label="設定"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-head">
              <h2>設定</h2>
              <button className="icon-btn" aria-label="閉じる" onClick={() => setSettingsOpen(false)}>
                <IconX />
              </button>
            </div>
            <div className="sheet-body">
              <div className="sheet-group">
                <span className="label">画面表示</span>
                <div className="theme-choice" role="group" aria-label="画面の明るさ">
                  {(
                    [
                      { id: "auto" as const, label: "自動", note: "端末の設定に合わせる" },
                      { id: "dark" as const, label: "ダーク", note: "暗い背景" },
                      { id: "light" as const, label: "ライト", note: "明るい背景" },
                    ] satisfies Array<{ id: ThemeMode; label: string; note: string }>
                  ).map((t) => (
                    <button
                      key={t.id}
                      className="theme-opt"
                      aria-pressed={theme === t.id}
                      onClick={() => setTheme(t.id)}
                    >
                      <span className="theme-opt-label">{t.label}</span>
                      <span className="theme-opt-note">{t.note}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="sheet-group">
                <span className="label">移動</span>
                <div className="sheet-links">
                  {links.map((n) => (
                    <button
                      key={n.id}
                      className="sheet-link"
                      aria-current={isCurrent(n.id) ? "page" : undefined}
                      onClick={() => {
                        setSettingsOpen(false);
                        navigate({ name: n.id });
                      }}
                    >
                      {n.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sheet-group">
                <span className="label">アカウント</span>
                {me ? (
                  <button
                    className="sheet-link"
                    onClick={() => {
                      setSettingsOpen(false);
                      void logout();
                    }}
                  >
                    ログアウト（{me.name}）
                  </button>
                ) : (
                  <button
                    className="sheet-link"
                    onClick={() => {
                      setSettingsOpen(false);
                      navigate({ name: "login" });
                    }}
                  >
                    ログイン
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`toast ${toast.err ? "err" : ""}`} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}
