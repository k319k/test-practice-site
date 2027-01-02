import { IconArrowLeft } from "../components/Icons";
import { DirLabel } from "../components/DirLabel";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppData, Book, Direction, itemKey } from "../lib/types";
import { countWeak, getProgress, todayKey } from "../lib/store";
import { dirLabel } from "../lib/quiz";
import { MATH_GROUPS, parseGen } from "../engine/math";
import { bookChoiceCount, CHOICE_COUNT_OPTIONS } from "../lib/choiceCount";

interface Props {
  book: Book | null;
  data: AppData;
  onOpenQuestionList: () => void;
  /** itemIds を渡すと、その項目だけから出題する（範囲・苦手） */
  onStart: (
    bookId: string,
    size: number,
    dir: Direction,
    typedEnabled: boolean,
    itemIds?: string[],
    timer?: { workMin: number; breakMin: number; longBreakMin: number },
    deadlinePlan?: { deadline: string; remainingDays: number; quota: number },
    choiceCount?: number,
    endless?: boolean,
  ) => void;
  onBack: () => void;
}

const SIZES = [5, 10, 20];
const MATH_GROUP_LABELS: Record<string, string> = { chu: "中学", "1a": "1A", "2b": "2B", "3c": "3C" };
const shortMathName = (name: string) => name.replace(/\s*[（(].*$/, "").trim() || name;

export function SetupView({ book, data, onOpenQuestionList, onStart, onBack }: Props) {
  const [size, setSize] = useState(10);
  const [dir, setDir] = useState<Direction>(data.settings.dir);
  const [typed, setTyped] = useState(data.settings.typedEnabled);
  const [choiceCount, setChoiceCount] = useState<number>(() => bookChoiceCount(book ?? {}));
  useEffect(() => {
    setChoiceCount(bookChoiceCount(book ?? {}));
  }, [book?.id, book?.choiceCount, book?.items.length]);
  const [mode, setMode] = useState<"all" | "weak" | "new">("all");
  const [deadline, setDeadline] = useState("");
  const [studyStyle, setStudyStyle] = useState<"set" | "timer" | "endless">("set");
  const timerEnabled = studyStyle === "timer";
  const endless = studyStyle === "endless";

  const groups = useMemo(() => {
    if (!book) return [];
    const out: Array<{ label: string; items: typeof book.items }> = [];
    // 分類番号（CSVのSection）がある教材は、そのまとまりで選べるようにする。
    // 区切りの数や1区切りの問題数は固定しない。
    if (book.items.every((it) => Number.isInteger(it.groupNo))) {
      const bySection = new Map<number, typeof book.items>();
      for (const item of book.items) {
        const key = item.groupNo as number;
        const list = bySection.get(key);
        if (list) list.push(item);
        else bySection.set(key, [item]);
      }
      for (const [sectionNo, items] of bySection) {
        out.push({ label: `セクション${sectionNo}`, items });
      }
      return out;
    }
    // 分類番号が無い教材は、これまでどおり通し番号を25項目ずつに区切る
    const chunk = 25;
    for (let i = 0; i < book.items.length; i += chunk) {
      const items = book.items.slice(i, i + chunk);
      const firstNo = items[0].no;
      const lastNo = items[items.length - 1].no;
      out.push({ label: firstNo !== null && lastNo !== null ? `${firstNo}–${lastNo}` : `${i + 1}–${i + items.length}`, items });
    }
    return out;
  }, [book]);

  // ── 数学：分野（中学数学・数学1A・2B・3C）や種類をまとめて選ぶ。何も選ばないのが初期状態 ──
  const isMath = book?.subject === "math";
  const mathTpls = useMemo(
    () =>
      isMath && book
        ? book.items.map((it) => ({ key: itemKey(it), name: it.prompt, groups: parseGen(it.gen)?.groups ?? [] }))
        : [],
    [isMath, book],
  );
  const [mathSel, setMathSel] = useState<Set<string>>(new Set());
  const [mathListOpen, setMathListOpen] = useState(false);
  const groupState = (gid: string) => {
    const nos = mathTpls.filter((t) => t.groups.includes(gid)).map((t) => t.key);
    const on = nos.filter((n) => mathSel.has(n)).length;
    return { nos, on, state: on === 0 ? "none" : on === nos.length ? "all" : "some" } as const;
  };
  function toggleMathGroup(gid: string) {
    const g = groupState(gid);
    const next = new Set(mathSel);
    if (g.state === "all") g.nos.forEach((n) => next.delete(n));
    else g.nos.forEach((n) => next.add(n));
    setMathSel(next);
  }
  function toggleMathOne(key: string) {
    const next = new Set(mathSel);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setMathSel(next);
  }

  const [selected, setSelected] = useState<Set<number> | null>(null);
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const [rangeOpen, setRangeOpen] = useState(false);
  useEffect(() => {
    setSelected(null);
    setMode("all");
    setRangeFrom("");
    setRangeTo("");
    // 教材を切り替えたら、前の教材の単元番号・一覧の開閉を持ち越さない
    setMathSel(new Set());
    setMathListOpen(false);
  }, [book?.id]);
  // 一覧に入りきらないときだけ「下に続きがある」合図を出す（監査7回目・中1）
  const rangeRef = useRef<HTMLDivElement | null>(null);
  const [rangeMore, setRangeMore] = useState(false);
  useEffect(() => {
    const el = rangeRef.current;
    if (!el) { setRangeMore(false); return; }
    // 末尾まで見たら合図を消す（監査8回目・低）
    const update = () => setRangeMore(el.scrollHeight - el.clientHeight - el.scrollTop > 4);
    update();
    el.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => { el.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [rangeOpen, groups.length]);

  // 範囲を1つ外したら「全体」ではなくなる（監査5回目・高2）
  function toggleGroup(idx: number) {
    setMode("all");
    setRangeFrom("");
    setRangeTo("");
    const next = new Set(selected ?? groups.map((_, i) => i));
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    // 全部選び直したときだけ「全体」に戻す。1つでも外れていれば部分選択
    setSelected(next.size === groups.length ? null : next);
  }

  if (!book) {
    return (
      <div className="page page-narrow setup-page">
        <p>教材が見つかりません。</p>
        <button className="btn" onClick={onBack}>ホームへ戻る</button>
      </div>
    );
  }

  const subjectTimer = data.settings.timerBySubject[book.subject] ?? {
    workMin: data.settings.timerWorkMin,
    breakMin: data.settings.timerBreakMin,
    longBreakMin: data.settings.timerLongBreakMin,
  };
  const weakCount = countWeak(data, book.id, book.items.map((i) => itemKey(i)), dir);
  const deadlineRemaining = deadline
    ? Math.ceil((new Date(`${deadline}T23:59:59`).getTime() - Date.now()) / 86_400_000)
    : null;
  // 番号で範囲を指定（例: 1〜100）。開始だけ・終了だけでも絞れる。
  // 教材の項目番号は固定せず、実際の no をそのまま使う。
  const numericNos = book.items.map((it) => it.no).filter((n): n is number => n !== null);
  const hasNumericNos = numericNos.length > 0;
  let minNo = hasNumericNos ? numericNos[0] : 1;
  let maxNo = minNo;
  for (const no of numericNos) {
    if (no < minNo) minNo = no;
    if (no > maxNo) maxNo = no;
  }
  const parseNo = (text: string): number | null => {
    const trimmed = text.trim();
    if (trimmed === "") return null;
    return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  };
  const rangeFromNo = parseNo(rangeFrom);
  const rangeToNo = parseNo(rangeTo);
  const numericRangeActive = !isMath && (rangeFrom.trim() !== "" || rangeTo.trim() !== "");
  const numericRangeError = numericRangeActive && (
    Number.isNaN(rangeFromNo) || Number.isNaN(rangeToNo) ||
    (rangeFromNo !== null && rangeToNo !== null && rangeFromNo > rangeToNo)
  );
  const numericRangeLabel = rangeFromNo !== null && rangeToNo !== null
    ? `${rangeFromNo}〜${rangeToNo}`
    : rangeFromNo !== null
      ? `${rangeFromNo}〜${maxNo}`
      : `${minNo}〜${rangeToNo ?? maxNo}`;
  // 範囲も苦手も、表示だけでなく出題の候補そのものを絞る（監査6回目・高1）
  let targetItems = book.items.filter((it) => {
    if (isMath) return mathSel.has(itemKey(it));
    if (numericRangeActive) {
      if (numericRangeError || it.no === null) return false;
      return (rangeFromNo === null || it.no >= rangeFromNo) && (rangeToNo === null || it.no <= rangeToNo);
    }
    if (mode === "weak") {
      const p = getProgress(data, book.id, itemKey(it), dir);
      return !!p && p.err > 0;
    }
    if (selected) {
      const idx = groups.findIndex((g) => g.items.some((x) => itemKey(x) === itemKey(it)));
      return selected.has(idx);
    }
    return true;
  });
  const today = todayKey();
  let deadlineQuota: number | null = null;
  let deadlinePlan: { deadline: string; remainingDays: number; quota: number } | undefined;
  if (deadlineRemaining !== null) {
    const saved = data.deadlinePlans[book.id];
    const isSamePlan = saved?.deadline === deadline && saved?.planDate === today;
    const unlearnedBase = targetItems.filter((it) => {
      const p = getProgress(data, book.id, itemKey(it), dir);
      return !p || p.asked === 0;
    }).length;
    const freshQuota = deadlineRemaining > 2 ? Math.ceil(unlearnedBase / (deadlineRemaining - 2)) : 0;
    deadlineQuota = isSamePlan ? saved!.quota : freshQuota;
    deadlinePlan = {
      deadline,
      remainingDays: deadlineRemaining,
      quota: deadlineQuota,
    };
    if (deadlineRemaining <= 2) {
      targetItems = targetItems.filter((it) => {
        const p = getProgress(data, book.id, itemKey(it), dir);
        return !!p && p.err > 0;
      });
    } else {
      const learned: typeof targetItems = [];
      const unlearned: typeof targetItems = [];
      targetItems.forEach((it) => {
        const p = getProgress(data, book.id, itemKey(it), dir);
        (p && p.asked > 0 ? learned : unlearned).push(it);
      });
      const shownNew = isSamePlan ? saved!.shownNew : 0;
      const remainingQuota = Math.max(0, deadlineQuota - shownNew);
      targetItems = [...learned, ...unlearned.slice(0, remainingQuota)];
    }
  }
  const targetCount = targetItems.length;
  const canStart = targetCount > 0;
  const unlearnedCount = targetItems.filter((it) => {
    const p = getProgress(data, book.id, itemKey(it), dir);
    return !p || p.asked === 0;
  }).length;
  const newDailyQuota =
    deadlineRemaining !== null
      ? deadlineRemaining > 2
        ? Math.max(0, (deadlineQuota ?? 0) - (data.deadlinePlans[book.id]?.deadline === deadline && data.deadlinePlans[book.id]?.planDate === today ? data.deadlinePlans[book.id].shownNew : 0))
        : 0
      : null;

  return (
    <div className={`page page-narrow setup-page${rangeOpen ? " range-open" : ""}`}>
      <div className="setup-layout">
        <div className="setup-main">
          <div className="setup-nav">
            <button className="btn-link small" onClick={onBack}><IconArrowLeft size={14} /> ホーム</button>
            <button className="btn-link small" onClick={onOpenQuestionList}>問題リスト</button>
          </div>
          <div className="kicker" style={{ marginTop: 14 }}>セット設定</div>
          <h1>{book.title}</h1>
          <p className="lede">
            {isMath ? `${book.items.length}種類の計算。数値は毎回変わります。` : `${book.items.length}項目から、未習・苦手・忘れかけを優先。`}
          </p>
          <p className="setup-guide">
            上から順に選ぶだけ。最初のままでよければ、そのまま「はじめる」で始められます。
          </p>

          {/* PC の縦768px級では2列に流して「はじめる」を画面内に収める（監査6回目・中） */}
          <section className="setup-step" aria-labelledby="setup-h-1">
            <div className="setup-step-head">
              <span className="setup-step-no num" aria-hidden="true">1</span>
              <h2 id="setup-h-1">出題の量</h2>
              <span className="setup-step-hint">何問・どんなペースで解くか</span>
            </div>
          <div className="setup-fields">
            <div className="field">
              <span className="label">セットの長さ</span>
              <div className="seg" role="group" aria-label="セットの長さ">
                {SIZES.map((s) => (
                  <button key={s} aria-pressed={size === s} onClick={() => setSize(s)}>
                    {s}問
                  </button>
                ))}
              </div>
              <span className="seg-label">標準は10問</span>
            </div>

            <div className="field">
              <span className="label">学習のスタイル</span>
              <div className="seg" role="group" aria-label="学習のスタイル">
                <button aria-pressed={studyStyle === "set"} onClick={() => setStudyStyle("set")}>セット</button>
                <button aria-pressed={studyStyle === "timer"} onClick={() => setStudyStyle("timer")}>タイマー学習</button>
                <button aria-pressed={studyStyle === "endless"} onClick={() => setStudyStyle("endless")}>無限</button>
              </div>
              <p className="tiny muted field-note">
                {studyStyle === "timer"
                  ? `タイマー学習は ${subjectTimer.workMin}分学習・${subjectTimer.breakMin}分休憩です。`
                  : studyStyle === "endless"
                    ? "終了するまで問題を出し続けます。"
                    : "決めた問数で終わります。"}
              </p>
            </div>

            <div className="field">
              <label className="label" htmlFor="exam-deadline">試験日・期限（任意）</label>
              <input
                id="exam-deadline"
                className="input"
                type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
              />
              {deadlineRemaining !== null ? (
                <p className="tiny muted field-note">
                  {deadlineRemaining <= 2
                    ? "残り2日以内は新しい項目を出さず、苦手の復習を優先します。"
                    : `本日の新規枠: ${newDailyQuota}問（残り${deadlineRemaining}日）`}
                </p>
              ) : (
                <p className="tiny muted field-note">
                  期限を入れると、残り日数から1日の目安を計算します。
                </p>
              )}
            </div>
          </div>
          </section>

          <section className="setup-step" aria-labelledby="setup-h-2">
            <div className="setup-step-head">
              <span className="setup-step-no num" aria-hidden="true">2</span>
              <h2 id="setup-h-2">出題の範囲</h2>
              <span className="setup-step-hint">{isMath ? "単元を選ぶ（複数可）" : "全体・苦手・番号・区切り"}</span>
            </div>
          <div className="setup-fields">
            {isMath ? (
              <div className="field">
                <span className="label">単元</span>
                <div className="math-unit-grid" role="group" aria-label="数学の単元">
                  {MATH_GROUPS.filter((g) => groupState(g.id).nos.length > 0).map((g) => {
                    const st = groupState(g.id);
                    return (
                      <button
                        key={g.id}
                        className="math-unit-option"
                        aria-label={`${MATH_GROUP_LABELS[g.id] ?? g.name}: ${st.on}/${st.nos.length}種類を選択`}
                        aria-pressed={st.state === "all"}
                        data-state={st.state}
                        onClick={() => toggleMathGroup(g.id)}
                      >
                        <span className="math-unit-option-name">{MATH_GROUP_LABELS[g.id] ?? g.name}</span>
                        <span className="math-unit-option-count">{st.on}/{st.nos.length}種類</span>
                      </button>
                    );
                  })}
                </div>
                <div className="range-head">
                  <button className="btn-link small" aria-expanded={mathListOpen} onClick={() => setMathListOpen((v) => !v)}>
                    {mathListOpen ? "一覧を閉じる" : "問題の種類を個別に選ぶ"}
                  </button>
                  <button className="btn-link small" onClick={() => setMathSel(new Set())} disabled={mathSel.size === 0}>
                    選択をすべて外す
                  </button>
                </div>
                <span className="tiny muted">
                  {mathSel.size === 0 ? "単元を選ぶと、はじめられます" : `${mathSel.size}種類を選択中`}
                </span>
                {mathListOpen && (
                  <div className="range-wrap math-topic-list">
                    <div className="range-grid" role="group" aria-label="数学の種類">
                      {mathTpls.map((t) => (
                        <button key={t.key} className="range-chip" aria-pressed={mathSel.has(t.key)} onClick={() => toggleMathOne(t.key)}>
                          <span>{shortMathName(t.name)}</span>
                          <span className="c">{t.groups.map((gid) => MATH_GROUP_LABELS[gid] ?? gid).join("・")}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
            <div className="field">
              <span className="label">範囲</span>
              <div className="seg" role="group" aria-label="出題範囲" style={{ marginBottom: 10 }}>
                <button aria-pressed={mode === "all" && !selected && !numericRangeActive} onClick={() => { setMode("all"); setSelected(null); setRangeFrom(""); setRangeTo(""); }}>全体</button>
                <button aria-pressed={mode === "weak"} onClick={() => { setMode("weak"); setSelected(null); setRangeFrom(""); setRangeTo(""); }}>苦手 {weakCount}</button>
              </div>
              {hasNumericNos && (<>
              <div className="number-range" role="group" aria-label="番号で範囲を指定">
                <span className="tiny muted">番号で指定</span>
                <input
                  id="range-from"
                  className="input num"
                  type="number"
                  inputMode="numeric"
                  min={minNo}
                  max={maxNo}
                  step={1}
                  placeholder={String(minNo)}
                  aria-label="開始番号"
                  value={rangeFrom}
                  onChange={(e) => { setMode("all"); setSelected(null); setRangeFrom(e.target.value); }}
                />
                <span className="number-range-sep">〜</span>
                <input
                  id="range-to"
                  className="input num"
                  type="number"
                  inputMode="numeric"
                  min={minNo}
                  max={maxNo}
                  step={1}
                  placeholder={String(maxNo)}
                  aria-label="終了番号"
                  value={rangeTo}
                  onChange={(e) => { setMode("all"); setSelected(null); setRangeTo(e.target.value); }}
                />
                {numericRangeActive && (
                  <button className="btn-link small" onClick={() => { setRangeFrom(""); setRangeTo(""); }}>クリア</button>
                )}
              </div>
              {numericRangeError ? (
                <p className="tiny muted field-note" role="alert">開始番号は終了番号以下にしてください。</p>
              ) : (
                <p className="tiny muted field-note">番号は {minNo}〜{maxNo} です。</p>
              )}
              </>)}
              {/* ボタンは一覧より上に置く。下に置くと、開いた瞬間の2度目のタップが
                  同じ位置のチップに当たって範囲が変わる（監査10回目・参考） */}
              <div className="range-head">
                <button
                  className="btn-link small"
                  aria-expanded={rangeOpen}
                  onClick={() => setRangeOpen((v) => !v)}
                >
                  {rangeOpen ? "範囲を閉じる" : "範囲をえらぶ"}
                </button>
                <span className="tiny muted">
                  いまの対象: {mode === "weak" ? `苦手 ${weakCount}項目` : `${targetCount}項目`}
                </span>
              </div>
              {rangeOpen && (
                <div className={`range-wrap${rangeMore ? " more" : ""}`}>
                  <div className="range-grid" ref={rangeRef} aria-label="出題範囲の区切り一覧" role="group">
                    {groups.map((g, idx) => {
                      // 「全体」なのに一部が外れている、という食い違いを作らない（監査5回目・高2）
                      const active = mode === "weak" || numericRangeActive ? false : selected ? selected.has(idx) : true;
                      return (
                        <button
                          key={g.label}
                          className="range-chip"
                          aria-pressed={active}
                          onClick={() => toggleGroup(idx)}
                        >
                          <span>{g.label}</span>
                          <span className="c num">{g.items.length}</span>
                        </button>
                      );
                    })}
                  </div>
                  {/* 行の高さは常に確保し、中身だけ切り替える。出し入れすると下の要素が25px動く（監査9回目・低） */}
                  <p className={`tiny muted range-more${rangeMore ? "" : " off"}`} aria-hidden={!rangeMore}>
                    全{groups.length}区切り・一覧はスクロールできます
                  </p>
                </div>
              )}
            </div>

            )}
          </div>
          </section>

          <section className="setup-step" aria-labelledby="setup-h-3">
            <div className="setup-step-head">
              <span className="setup-step-no num" aria-hidden="true">3</span>
              <h2 id="setup-h-3">答え方</h2>
              <span className="setup-step-hint">向き・解答のしかた・選択肢の数</span>
            </div>
          <div className="setup-fields">
            {!isMath && (
            <div className="field">
              <span className="label">出題の向き</span>
              <div className="seg" role="group" aria-label="出題の向き">
                <button aria-pressed={dir === "fwd"} onClick={() => setDir("fwd")}><DirLabel text={dirLabel(book.subject, "fwd")} /></button>
                <button aria-pressed={dir === "rev"} onClick={() => setDir("rev")}><DirLabel text={dirLabel(book.subject, "rev")} /></button>
              </div>
            </div>
            )}

            <div className="field">
              <span className="label">解答のしかた</span>
              <div className="seg" role="group" aria-label="解答のしかた">
                <button aria-pressed={!typed} onClick={() => setTyped(false)}>選択式</button>
                <button aria-pressed={typed} onClick={() => setTyped(true)}>選択＋入力</button>
              </div>
              <p className="tiny muted field-note">
                慣れてきたら入力式に進みます。
              </p>
            </div>

            {!isMath && (
            <div className="field">
              <span className="label">選択肢の数</span>
              <div className="seg" role="group" aria-label="選択肢の数">
                {CHOICE_COUNT_OPTIONS.map((n) => (
                  <button key={n} aria-pressed={choiceCount === n} onClick={() => setChoiceCount(n)}>
                    {n}択
                  </button>
                ))}
              </div>
              <p className="tiny muted field-note">
                選択式のときに表示する選択肢の数です。
              </p>
            </div>
            )}
          </div>
          </section>
        </div>

        {/* PC では右に「この設定と、この教材のようす」。押す前に何問・どの向きかが読める */}
        <aside className="setup-aside" aria-label="この設定ではじめる">
          <div className="setup-card">
            <span className="label">この設定ではじめる</span>
            <p className="setup-card-title">{book.title}</p>
            <dl className="setup-summary">
              <div>
                <dt>長さ</dt>
                <dd className="num">{endless ? "無限" : timerEnabled ? "タイマー" : `${size}問`}</dd>
              </div>
              <div>
                <dt>範囲</dt>
                <dd>{isMath ? `${mathSel.size}種類` : numericRangeActive ? (numericRangeError ? "番号を確認" : numericRangeLabel) : mode === "weak" ? "苦手だけ" : selected ? `${selected.size}区切り` : "全体"}</dd>
              </div>
              <div>
                <dt>向き</dt>
                <dd><DirLabel text={dirLabel(book.subject, dir)} /></dd>
              </div>
              <div>
                <dt>解答</dt>
                <dd>{typed ? "選択＋入力" : "選択式"}</dd>
              </div>
              {!isMath && (
              <div>
                <dt>選択肢</dt>
                <dd className="num">{choiceCount}択</dd>
              </div>
              )}
            </dl>
            <p className="tiny muted setup-card-count">
              候補 {targetCount}項目から出題します
            </p>
            <div className="setup-foot setup-foot-inline">
              <button
                className="btn block big"
                style={{ marginTop: 0 }}
                disabled={!canStart}
                onClick={() => onStart(
                  book.id,
                  timerEnabled ? 1000 : size,
                  dir,
                  typed,
                  targetItems.map((i) => itemKey(i)),
                  timerEnabled
                    ? {
                        workMin: subjectTimer.workMin,
                        breakMin: subjectTimer.breakMin,
                        longBreakMin: subjectTimer.longBreakMin,
                      }
                    : undefined,
                  deadlinePlan,
                  choiceCount,
                  endless,
                )}
              >
                {canStart
                  ? endless
                    ? "無限学習をはじめる"
                    : timerEnabled
                      ? "タイマー学習をはじめる"
                      : `${size}問をはじめる`
                  : isMath
                    ? "単元を選んでください"
                    : "選んだ範囲に問題がありません"}
              </button>
            </div>
            <p className="tiny muted setup-note">
              途中でやめても、解いた分は記録されます。
            </p>
          </div>

          {/* 選ぶ材料。項目数と苦手の数が分かると、範囲を絞る判断がしやすい */}
          <div className="setup-facts">
            <div className="rule-head">
              <h2>この教材</h2>
            </div>
            <dl className="setup-facts-list">
              <div>
                <dt>項目数</dt>
                <dd className="num">{book.items.length}</dd>
              </div>
              <div>
                <dt>苦手</dt>
                <dd className="num">{weakCount}</dd>
              </div>
              <div>
                <dt>区切り</dt>
                <dd className="num">{groups.length}</dd>
              </div>
            </dl>
            <p className="tiny muted" style={{ margin: "8px 0 0" }}>
              苦手は、まちがえた回数が残っている項目です。範囲を「苦手」にすると、その項目だけを出します。
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
