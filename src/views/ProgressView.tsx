import { useMemo } from "react";
import { AppData, Book, itemKey } from "../lib/types";
import { getProgress, periodCount, todayKey } from "../lib/store";

interface Props {
  books: Book[];
  data: AppData;
  onOpenBook: (id: string) => void;
}

export function ProgressView({ books, data, onOpenBook }: Props) {
  const week = periodCount(data, 7);

  const days = useMemo(() => {
    const out: Array<{ key: string; label: string; n: number; correct: number }> = [];
    const cursor = new Date();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(cursor);
      d.setDate(d.getDate() - i);
      const key = todayKey(d.getTime());
      const log = data.daily[key];
      const n = log ? log.cntChoice + log.cntTyped + log.cntSelf : 0;
      out.push({ key, label: `${d.getMonth() + 1}/${d.getDate()}`, n, correct: log?.cntRanked ?? 0 });
    }
    return out;
  }, [data.daily]);

  const maxN = Math.max(10, ...days.map((d) => d.n));
  const total14 = days.reduce((sum, d) => sum + d.n, 0);

  // 苦手（err > 0）の上位。同じ項目の fwd/rev は1行にまとめ、誤答数を合算する
  const weakAll = useMemo(() => {
    const rows: Array<{ book: Book; key: string; prompt: string; answer: string; err: number; level: number }> = [];
    for (const book of books) {
      for (const it of book.items) {
        let err = 0;
        let level = 0;
        for (const dir of ["fwd", "rev"] as const) {
          const p = getProgress(data, book.id, itemKey(it), dir);
          if (p && p.err > 0) {
            err += p.err;
            level = Math.max(level, p.level);
          }
        }
        if (err > 0) rows.push({ book, key: itemKey(it), prompt: it.prompt, answer: it.answer, err, level });
      }
    }
    return rows.sort((a, b) => b.err - a.err);
  }, [books, data.progress]);
  const weak = weakAll.slice(0, 30);

  const mastery = useMemo(() => {
    const out: Array<{ book: Book; seen: number; stable: number }> = [];
    for (const book of books) {
      let seen = 0;
      let stable = 0;
      for (const it of book.items) {
        let asked = false;
        let stableItem = false;
        for (const dir of ["fwd", "rev"] as const) {
          const p = getProgress(data, book.id, itemKey(it), dir);
          if (p && p.asked > 0) asked = true;
          if (p && p.level >= 3) stableItem = true;
        }
        if (asked) {
          seen++;
          if (stableItem) stable++;
        }
      }
      out.push({ book, seen, stable });
    }
    return out.filter((m) => m.seen > 0);
  }, [books, data.progress]);

  return (
    <div className="page">
      <div className="kicker">記録</div>
      <h1>自分の記録</h1>
      <p className="lede">数字はこの端末と、ログイン中のアカウントの記録を合わせたものです。</p>

      <div className="stat-strip" style={{ marginTop: 22 }}>
        <div className="stat">
          <div className="k">学習日</div>
          <div className="v num">{week.days}<span className="u">日</span></div>
        </div>
        <div className="stat">
          <div className="k">解答数</div>
          <div className="v num">{week.count}<span className="u">問</span></div>
        </div>
        <div className="stat">
          <div className="k">苦手</div>
          <div className="v num">{weakAll.length}<span className="u">件</span></div>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 20 }}>
        <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
          <h3>直近14日の解答数</h3>
          <span className="tiny muted">棒 = 解答数 / 青 = 初回正解</span>
        </div>
        <div
          className={`bar-chart${total14 === 0 ? " is-empty" : ""}`}
          role={total14 === 0 ? undefined : "img"}
          aria-label={total14 === 0 ? undefined : "直近14日の解答数"}
        >
          {total14 === 0 ? (
            <p className="chart-empty">まだ記録がありません。<br />1セット解くとここに棒が出ます。</p>
          ) : (
            days.map((d) => (
              <div className="bar-col" key={d.key}>
                <div className="bar-track">
                  {/* 0 の日は棒を出さない。min-height で底に線が並ぶと棒に見えない */}
                  {d.n > 0 && <div className="bar-total" style={{ height: `${(d.n / maxN) * 100}%` }} />}
                  {d.correct > 0 && <div className="bar-correct" style={{ height: `${(d.correct / maxN) * 100}%` }} />}
                </div>
                <span className="bar-label">{d.label}</span>
              </div>
            ))
          )}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))", gap: 20, marginTop: 20, alignItems: "start" }}>
        <div className="panel">
          <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
            <h3>教材ごとの定着</h3>
          </div>
          {mastery.length === 0 && <p className="small muted" style={{ marginTop: 12 }}>まだ学習記録がありません。</p>}
          {mastery.map((m) => {
            const pct = m.seen > 0 ? Math.round((m.stable / m.seen) * 100) : 0;
            return (
              <div className="mastery-row" key={m.book.id}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.book.title}</span>
                <span className="meter">
                  <i className={pct >= 60 ? "" : pct >= 30 ? "mid" : "low"} style={{ width: `${pct}%` }} />
                </span>
                <span className="num tiny muted">{pct}%</span>
              </div>
            );
          })}
          {mastery.length > 0 && <p className="tiny muted" style={{ marginTop: 10 }}>定着 = 習熟段階 L3 の項目の割合。</p>}
        </div>

        <div className="panel">
          <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
            <h3>苦手な問題</h3>
            <span className="tiny muted">{weakAll.length > 12 ? `上位12 / ${weakAll.length}件` : ""}</span>
          </div>
          {weak.length === 0 && <p className="small muted" style={{ marginTop: 12 }}>苦手として記録された問題はまだありません。</p>}
          {weak.length > 0 && (
            <table className="wrong-table">
              <thead>
                <tr>
                  <th>問題</th>
                  <th style={{ width: 90 }}>正解</th>
                  <th style={{ width: 48 }}>誤答</th>
                </tr>
              </thead>
              <tbody>
                {weak.slice(0, 12).map((w) => (
                  <tr key={`${w.book.id}-${w.key}`}>
                    <td className="q">{w.prompt}</td>
                    <td>{w.answer}</td>
                    <td className="num" style={{ color: "var(--shu-ink)" }}>{w.err}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {weak.length > 0 && (
            <button className="btn ghost block" style={{ marginTop: 14 }} onClick={() => onOpenBook(weak[0].book.id)}>
              いちばん苦手な教材を練習する
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
