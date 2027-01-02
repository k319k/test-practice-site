import { useState } from "react";
import { QuizRecord } from "../lib/quizTypes";
import { Button } from "../components/ui/button";

const WRONG_PAGE_SIZE = 10;

function pageList(total: number, current: number): Array<number | "ellipsis"> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out: Array<number | "ellipsis"> = [1];
  const from = Math.max(2, current - 1);
  const to = Math.min(total - 1, current + 1);
  if (from > 2) out.push("ellipsis");
  for (let n = from; n <= to; n++) out.push(n);
  if (to < total - 1) out.push("ellipsis");
  out.push(total);
  return out;
}

interface Props {
  result: { records: QuizRecord[]; bookTitle: string; size: number; itemIds?: string[] };
  onHome: () => void;
  onAgain: () => void;
  onWeak: () => void;
}

export function ResultView({ result, onHome, onAgain, onWeak }: Props) {
  // 1.2秒未満の連打は正誤の記録に含めない（設計書 5.7）
  const initial = result.records.filter((r) => !r.retry && !r.tooFast);
  const firstCorrect = initial.filter((r) => r.correct).length;
  const rate = initial.length > 0 ? Math.round((firstCorrect / initial.length) * 100) : 0;
  const wrongs = initial.filter((r) => !r.correct);
  const reviewed = result.records.filter((r) => r.retry && r.correct);
  // 1.2秒未満は連打として記録対象外（設計書 5.7）。平均にも入れない
  const timed = initial.filter((r) => r.mode !== "writing" && r.ms >= 1200);
  const avgMs = timed.length > 0 ? Math.round(timed.reduce((s, r) => s + r.ms, 0) / timed.length) : 0;
  const discarded = result.records.filter((r) => r.tooFast || (r.mode !== "writing" && r.ms < 1200)).length;
  const [wrongPage, setWrongPage] = useState(1);
  const wrongPageCount = Math.max(1, Math.ceil(wrongs.length / WRONG_PAGE_SIZE));
  const currentWrongPage = Math.min(wrongPage, wrongPageCount);
  const pageWrongs = wrongs.slice((currentWrongPage - 1) * WRONG_PAGE_SIZE, currentWrongPage * WRONG_PAGE_SIZE);
  const goWrongPage = (next: number) => {
    const clamped = Math.min(wrongPageCount, Math.max(1, next));
    setWrongPage(clamped);
    document.querySelector(".result-wrong")?.scrollIntoView({ block: "start", behavior: "auto" });
  };
  const pager = wrongPageCount > 1 ? (
    <nav className="pager" aria-label="間違えた問題のページ">
      <button type="button" className="pager-btn" onClick={() => goWrongPage(currentWrongPage - 1)} disabled={currentWrongPage <= 1} aria-label="前のページ">前へ</button>
      <span className="pager-pages">
        {pageList(wrongPageCount, currentWrongPage).map((p, i) =>
          p === "ellipsis" ? (
            <span key={`gap-${i}`} className="pager-gap" aria-hidden="true">…</span>
          ) : (
            <button
              type="button"
              key={p}
              className={`pager-num${p === currentWrongPage ? " is-current" : ""}`}
              aria-current={p === currentWrongPage ? "page" : undefined}
              aria-label={`${p}ページ目`}
              onClick={() => goWrongPage(p)}
            >
              {p}
            </button>
          ),
        )}
      </span>
      <button type="button" className="pager-btn" onClick={() => goWrongPage(currentWrongPage + 1)} disabled={currentWrongPage >= wrongPageCount} aria-label="次のページ">次へ</button>
      <span className="pager-info tiny muted">{currentWrongPage}/{wrongPageCount}ページ</span>
    </nav>
  ) : null;

  return (
    <div className="page page-narrow result-page">
      <div className="kicker">結果</div>
      <h1>{result.bookTitle}</h1>

      {initial.length === 0 && !reviewed.length && discarded === 0 && (
        <div className="empty" style={{ marginTop: 18 }}>
          <p style={{ margin: 0 }}>記録に残った問題がありません。</p>
          <p className="small" style={{ marginTop: 6, marginBottom: 0 }}>
            1.2秒未満の解答は連打として数えないためです。ゆっくり解いてみましょう。
          </p>
        </div>
      )}

      <div className={`result-hero${initial.length === 0 ? " is-empty" : ""}`}>
        <div className="score-hero" style={{ display: initial.length === 0 ? "none" : undefined }}>
          <div className="score-main">
            <span className="big num">{firstCorrect}</span>
            <span className="den num">/ {initial.length}</span>
          </div>
          <div className="score-facts">
            <span className="score-rate"><b className="num">{rate}%</b> 初回正答率</span>
            <span className="score-time">
              {timed.length > 0 ? `平均 ${(avgMs / 1000).toFixed(1)} 秒 / 問` : "時間の記録なし"}
            </span>
          </div>
        </div>
        {discarded > 0 && (
          <p className="result-note">
            {discarded}問は1.2秒未満のため、記録に含めていません。
          </p>
        )}
        {reviewed.length > 0 && (
          <p className="result-note is-green">
            復習で {reviewed.length} 問 正解しました（初回の成績には含めません）。
          </p>
        )}
        {initial.length === 0 && (reviewed.length > 0 || discarded > 0) && (
          <p className="result-note">記録に残った問題がありません。</p>
        )}
      </div>

      <div className="result-actions">
        <Button variant="sub" className="result-action" onClick={onAgain}>もう1セット</Button>
        <Button variant="ghost" className="result-action" onClick={onWeak}>苦手一覧を見る</Button>
        <Button variant="ghost" className="result-action" onClick={onHome}>ホーム</Button>
      </div>
      {initial.length > 0 && (
        <p className="tiny muted result-action-note">
          間違えた問題は、次のセットでも優先して出題されます。
        </p>
      )}

      <section className="result-wrong">
        <div className="rule-head">
          <h2>間違えた問題</h2>
          <span className="tiny muted">{wrongs.length}問</span>
        </div>
        {wrongs.length === 0 && initial.length > 0 ? (
          <div className="empty">
            全問正解です。次のセットに進みましょう。
          </div>
        ) : wrongs.length === 0 ? (
          <div className="empty">
            判定できる問題がありませんでした。
          </div>
        ) : (
          <>
            {pager}
            <ul className="wrong-list" aria-label="間違えた問題の一覧">
              {pageWrongs.map((r, i) => (
                <li key={`${r.itemId}-${i}`} className="wrong-item">
                  <span className="wrong-no num">{Number.isFinite(r.no) ? r.no : r.itemId}</span>
                  <div className="wrong-body">
                    <div className="wrong-q">{r.prompt}</div>
                    <div className="wrong-a"><span className="wrong-a-label">正解</span>{r.answer}</div>
                  </div>
                </li>
              ))}
            </ul>
            {pager}
          </>
        )}
      </section>
    </div>
  );
}
