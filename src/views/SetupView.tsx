import { useEffect, useMemo, useRef, useState } from "react";
import { AppData, Book, Direction } from "../lib/types";
import { countWeak, getProgress } from "../lib/store";
import { dirLabel } from "../lib/quiz";
import { MATH_GROUPS, parseGen } from "../engine/math";

interface Props {
  book: Book | null;
  data: AppData;
  /** itemIds を渡すと、その項目だけから出題する（範囲・苦手） */
  onStart: (bookId: string, size: number, dir: Direction, typedEnabled: boolean, itemIds?: string[]) => void;
  onBack: () => void;
}

const SIZES = [5, 10, 20];

export function SetupView({ book, data, onStart, onBack }: Props) {
  const [size, setSize] = useState(10);
  const [dir, setDir] = useState<Direction>(data.settings.dir);
  const [typed, setTyped] = useState(data.settings.typedEnabled);
  const [mode, setMode] = useState<"all" | "weak" | "new">("all");

  const groups = useMemo(() => {
    if (!book) return [];
    // 漢字の教材はページ単位のまとまりに分ける（20〜40項目）
    const chunk = 25;
    const out: Array<{ label: string; items: typeof book.items }> = [];
    for (let i = 0; i < book.items.length; i += chunk) {
      const items = book.items.slice(i, i + chunk);
      out.push({ label: `${items[0].no}–${items[items.length - 1].no}`, items });
    }
    return out;
  }, [book]);

  // ── 数学：分野（中学数学・数学1A・2B・3C）や種類をまとめて選ぶ。何も選ばないのが初期状態 ──
  const isMath = book?.subject === "math";
  const mathTpls = useMemo(
    () =>
      isMath && book
        ? book.items.map((it) => ({ no: it.no, name: it.prompt, groups: parseGen(it.gen)?.groups ?? [] }))
        : [],
    [isMath, book],
  );
  const [mathSel, setMathSel] = useState<Set<number>>(new Set());
  const [mathListOpen, setMathListOpen] = useState(false);
  const groupState = (gid: string) => {
    const nos = mathTpls.filter((t) => t.groups.includes(gid)).map((t) => t.no);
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
  function toggleMathOne(no: number) {
    const next = new Set(mathSel);
    if (next.has(no)) next.delete(no);
    else next.add(no);
    setMathSel(next);
  }

  const [selected, setSelected] = useState<Set<number> | null>(null);
  const [rangeOpen, setRangeOpen] = useState(false);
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

  const weakCount = countWeak(data, book.id, book.items.map((i) => String(i.no)), dir);
  // 範囲も苦手も、表示だけでなく出題の候補そのものを絞る（監査6回目・高1）
  const targetItems = book.items.filter((it) => {
    if (isMath) return mathSel.has(it.no);
    if (mode === "weak") {
      const p = getProgress(data, book.id, String(it.no), dir);
      return !!p && p.err > 0;
    }
    if (selected) {
      const idx = groups.findIndex((g) => g.items.some((x) => x.no === it.no));
      return selected.has(idx);
    }
    return true;
  });
  const targetCount = targetItems.length;
  const canStart = targetCount > 0;

  return (
    <div className={`page page-narrow setup-page${rangeOpen ? " range-open" : ""}`}>
      <div className="setup-layout">
        <div className="setup-main">
          <button className="btn-link small" onClick={onBack}>← ホーム</button>
          <div className="kicker" style={{ marginTop: 14 }}>セット設定</div>
          <h1>{book.title}</h1>
          <p className="lede">
            {isMath ? `${book.items.length}種類の計算。数値は毎回変わります。` : `${book.items.length}項目から、未習・苦手・忘れかけを優先。`}
          </p>

          {/* PC の縦768px級では2列に流して「はじめる」を画面内に収める（監査6回目・中） */}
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

            {isMath ? (
              <div className="field">
                <span className="label">分野</span>
                <div className="seg" role="group" aria-label="分野をまとめて選ぶ" style={{ marginBottom: 10 }}>
                  {MATH_GROUPS.filter((g) => groupState(g.id).nos.length > 0).map((g) => {
                    const st = groupState(g.id);
                    return (
                      <button key={g.id} aria-pressed={st.state === "all"} data-state={st.state} onClick={() => toggleMathGroup(g.id)}>
                        {g.name}
                        <span className="num" style={{ marginLeft: 4, opacity: 0.75 }}>{st.on}/{st.nos.length}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="range-head">
                  <button className="btn-link small" aria-expanded={mathListOpen} onClick={() => setMathListOpen((v) => !v)}>
                    {mathListOpen ? "種類の一覧を閉じる" : "種類を個別に選ぶ"}
                  </button>
                  <button className="btn-link small" onClick={() => setMathSel(new Set())} disabled={mathSel.size === 0}>
                    選択をすべて外す
                  </button>
                </div>
                <span className="tiny muted">
                  {mathSel.size === 0 ? "分野か種類を選ぶと、はじめられます（初期は何も選ばれていません）" : `${mathSel.size}種類を選択中`}
                </span>
                {mathListOpen && (
                  <div className="range-wrap">
                    <div className="range-grid" role="group" aria-label="数学の種類">
                      {mathTpls.map((t) => (
                        <button key={t.no} className="range-chip" aria-pressed={mathSel.has(t.no)} onClick={() => toggleMathOne(t.no)}>
                          <span>{t.name}</span>
                          <span className="c">{t.groups.map((gid) => MATH_GROUPS.find((g) => g.id === gid)?.name ?? gid).join("・")}</span>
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
                <button aria-pressed={mode === "all" && !selected} onClick={() => { setMode("all"); setSelected(null); }}>全体</button>
                <button aria-pressed={mode === "weak"} onClick={() => { setMode("weak"); setSelected(null); }}>苦手 {weakCount}</button>
              </div>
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
                      const active = mode === "weak" ? false : selected ? selected.has(idx) : true;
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

            {!isMath && (
            <div className="field">
              <span className="label">出題の向き</span>
              <div className="seg" role="group" aria-label="出題の向き">
                <button aria-pressed={dir === "fwd"} onClick={() => setDir("fwd")}>{dirLabel(book.subject, "fwd")}</button>
                <button aria-pressed={dir === "rev"} onClick={() => setDir("rev")}>{dirLabel(book.subject, "rev")}</button>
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
                習熟すると入力式に進みます（設計書 5.5）。
              </p>
            </div>
          </div>
        </div>

        {/* PC では右に「この設定と、この教材のようす」。押す前に何問・どの向きかが読める */}
        <aside className="setup-aside" aria-label="この設定ではじめる">
          <div className="setup-card">
            <span className="label">この設定で</span>
            <p className="setup-card-title">{book.title}</p>
            <dl className="setup-summary">
              <div>
                <dt>長さ</dt>
                <dd className="num">{size}問</dd>
              </div>
              <div>
                <dt>範囲</dt>
                <dd>{isMath ? `${mathSel.size}種類` : mode === "weak" ? "苦手だけ" : selected ? `${selected.size}区切り` : "全体"}</dd>
              </div>
              <div>
                <dt>向き</dt>
                <dd>{dirLabel(book.subject, dir)}</dd>
              </div>
              <div>
                <dt>解答</dt>
                <dd>{typed ? "選択＋入力" : "選択式"}</dd>
              </div>
            </dl>
            <p className="tiny muted setup-card-count">
              候補 {targetCount}項目から出題します
            </p>
            <div className="setup-foot setup-foot-inline">
              <button
                className="btn block big"
                style={{ marginTop: 0 }}
                disabled={!canStart}
                onClick={() => onStart(book.id, size, dir, typed, targetItems.map((i) => String(i.no)))}
              >
                {canStart ? `${size}問をはじめる` : isMath ? "分野か種類を選んでください" : "選んだ範囲に問題がありません"}
              </button>
            </div>
            <p className="tiny muted setup-note">
              起動から2操作以内。途中でやめても、解いた分は記録されます。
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
