import { QuizRecord } from "../lib/quizTypes";
import { Button } from "../components/ui/button";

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

  return (
    <div className="page page-narrow result-page">
      <div className="kicker">結果</div>
      <h1>{result.bookTitle}</h1>

      {initial.length === 0 && (
        <div className="empty" style={{ marginTop: 18 }}>
          <p style={{ margin: 0 }}>記録に残った問題がありません。</p>
          <p className="small" style={{ marginTop: 6, marginBottom: 0 }}>
            1.2秒未満の解答は連打として数えないためです。ゆっくり解いてみましょう。
          </p>
        </div>
      )}

      <div className="score-hero" style={{ display: initial.length === 0 ? "none" : undefined }}>
        <div>
          <div className="big num">{firstCorrect}</div>
          <div className="tiny muted">初回正答</div>
        </div>
        <div className="den num">/ {initial.length}</div>
        <div className="msg">
          <b style={{ fontSize: 20 }}>{rate}%</b>
          <br />
          <span className="small">
            {timed.length > 0 ? `平均 ${(avgMs / 1000).toFixed(1)} 秒 / 問` : "時間の記録なし"}
          </span>
        </div>
      </div>

      {discarded > 0 && (
        <p className="small" style={{ marginTop: 10, color: "var(--ink-faint)" }}>
          {discarded}問は1.2秒未満のため、記録に含めていません。
        </p>
      )}

      {reviewed.length > 0 && (
        <p className="small" style={{ marginTop: 14, color: "var(--green-ink)" }}>
          復習で {reviewed.length} 問 正解しました（初回の成績には含めません）。
        </p>
      )}

      <div style={{ marginTop: 26 }}>
        <div className="rule-head" style={{ marginBottom: 4 }}>
          <h2>間違えた問題</h2>
          <span className="tiny muted">{wrongs.length}問</span>
        </div>
        {wrongs.length === 0 && initial.length > 0 ? (
          <div className="empty" style={{ marginTop: 14 }}>
            全問正解です。次のセットに進みましょう。
          </div>
        ) : wrongs.length === 0 ? (
          <div className="empty" style={{ marginTop: 14 }}>
            判定できる問題がありませんでした。
          </div>
        ) : (
          <div className="wrong-scroll" role="region" aria-label="間違えた問題の一覧">
            <table className="wrong-table">
              <thead>
                <tr>
                  <th style={{ width: 64 }}>No.</th>
                  <th>問題</th>
                  <th style={{ width: 120 }}>正解</th>
                </tr>
              </thead>
              <tbody>
                {wrongs.map((r) => (
                  <tr key={r.itemId}>
                    <td className="num muted">{r.no}</td>
                    <td className="q">{r.prompt}</td>
                    <td className="a">{r.answer}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="result-actions">
        <Button variant="sub" className="result-action" onClick={onAgain}>もう1セット</Button>
        <Button variant="ghost" className="result-action" onClick={onWeak}>苦手一覧を見る</Button>
        <Button variant="ghost" className="result-action" onClick={onHome}>ホーム</Button>
      </div>
      {initial.length > 0 && (
        <p className="tiny muted" style={{ marginTop: 14 }}>
          間違えた問題は、次のセットでも優先して出題されます。
        </p>
      )}
    </div>
  );
}
