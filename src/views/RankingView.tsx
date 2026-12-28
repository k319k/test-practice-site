import { IconArrowLeft } from "../components/Icons";
import { useEffect, useState } from "react";
import { AppData, DailyLog, UserInfo } from "../lib/types";
import { api } from "../lib/api";
import { periodCount } from "../lib/store";

interface Props {
  online: boolean;
  user: UserInfo | null;
  localDaily: Record<string, DailyLog>;
  onBack: () => void;
  onLogin: () => void;
}

type Period = "week" | "month";

export function RankingView({ online, user, localDaily, onBack, onLogin }: Props) {
  const [tab, setTab] = useState<"class" | "personal">("class");
  const [period, setPeriod] = useState<Period>("week");
  const [rows, setRows] = useState<Array<{ klass: string; avg: number; people?: number }>>([]);
  const [personal, setPersonal] = useState<Array<{ nickname: string; count: number }>>([]);
  const [me, setMe] = useState<{ rank: number | null; count: number }>({ rank: null, count: 0 });
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    // 未ログインはサーバが401を返す。通信してから失敗を出すのではなく、
    // 最初から「ログインすると見られる」と案内する（ランキングはログイン必須）。
    if (!user) {
      setRows([]);
      setPersonal([]);
      setMe({ rank: null, count: 0 });
      setErr(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setErr(null);
    api
      .ranking(period)
      .then((r) => {
        if (cancelled) return;
        setRows(r.classRanking ?? []);
        setPersonal(r.personal ?? []);
        setMe(r.me ?? { rank: null, count: 0 });
      })
      .catch((e: Error) => {
        if (!cancelled) setErr(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [period, user]);

  // サーバが空でも、この端末の学習量は表示する
  const local = periodCount({ daily: localDaily } as AppData, period === "month" ? 30 : 7);

  return (
    <div className="page page-narrow ranking-page">
      <button className="page-back" onClick={onBack}>
        <IconArrowLeft size={16} /> ホームへ
      </button>
      <div className="kicker">ランキング</div>
      <h1>学習量ランキング</h1>
      <p className="lede">
        初回で正解した数で競います（再出題・自作テスト・1.2秒未満の解答は含めません）。成績や評価には使いません。
      </p>

      {/* 期間と種類は別のスイッチ。横に並べるときも、折り返すときも間を空ける */}
      <div className="seg-row">
        <div className="seg-field">
          <span className="seg-heading" id="ranking-period-label">期間</span>
          <div className="seg" role="group" aria-labelledby="ranking-period-label">
            <button aria-pressed={period === "week"} onClick={() => setPeriod("week")}>週間</button>
            <button aria-pressed={period === "month"} onClick={() => setPeriod("month")}>月間</button>
          </div>
        </div>
        <div className="seg-field">
          <span className="seg-heading" id="ranking-kind-label">範囲</span>
          <div className="seg" role="group" aria-labelledby="ranking-kind-label">
            <button aria-pressed={tab === "class"} onClick={() => setTab("class")}>クラス対抗</button>
            <button aria-pressed={tab === "personal"} onClick={() => setTab("personal")}>個人</button>
          </div>
        </div>
      </div>

      {!online && <div className="notice" style={{ marginTop: 16 }}>オフラインのため、いまはこの端末の記録だけ表示しています。</div>}
      {/* エラーは表の中の1文に寄せる。同じことを2か所で言わない（監査5回目・中） */}

      <div className="panel ranking-panel">
        {loading && <p className="small muted">読み込み中…</p>}
        {!loading && tab === "class" && (
          rows.length > 0 ? (
            <table className="wrong-table">
              <thead>
                <tr>
                  <th style={{ width: 56 }}>順位</th>
                  <th>クラス</th>
                  <th style={{ width: 130 }}>1人あたり平均</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.klass}>
                    <td className="num muted">{i + 1}</td>
                    <td style={{ fontWeight: 600 }}>{r.klass}</td>
                    <td className="num">
                      {r.avg.toFixed(1)}問
                      {r.people !== undefined && <span className="tiny muted">（{r.people}人）</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="ranking-empty">
              <h2>{!user ? "ランキングに参加するには" : err ? "集計を読み込めませんでした" : "まだクラスの集計がありません"}</h2>
              <p>
                {!user
                  ? "ログインすると、クラス対抗ランキングが表示されます。成績や評価には使いません。"
                  : err
                    ? "時間をおいて、もう一度開いてください。"
                    : "集計は1時間ごとに更新されます。学習が集まるとここに表示されます。"}
              </p>
              <div className="ranking-empty-actions">
                {!user && (
                  <button className="btn" onClick={onLogin}>ログインして参加する</button>
                )}
                {(!user || !err) && (
                  <button className="btn ghost" onClick={onBack}>ホームで学習を始める</button>
                )}
              </div>
            </div>
          )
        )}

        {!loading && tab === "personal" && (
          personal.length > 0 ? (
            <table className="wrong-table">
              <thead>
                <tr>
                  <th style={{ width: 56 }}>順位</th>
                  <th>ニックネーム</th>
                  <th style={{ width: 100 }}>初回正解</th>
                </tr>
              </thead>
              <tbody>
                {personal.map((p, i) => (
                  <tr key={p.nickname}>
                    <td className="num muted">{i + 1}</td>
                    <td>{p.nickname}</td>
                    <td className="num">{p.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="ranking-empty">
              <h2>{!user ? "ランキングに参加するには" : "参加者はまだいません"}</h2>
              <p>
                {!user
                  ? "ログインすると、個人ランキングが表示されます。ニックネームで参加した人だけが対象です。"
                  : "個人ランキングは、設定で参加した人だけに表示されます。ニックネームを登録すると参加できます。"}
              </p>
              <div className="ranking-empty-actions">
                {!user && (
                  <button className="btn" onClick={onLogin}>ログインして参加する</button>
                )}
                <button className="btn ghost" onClick={onBack}>ホームで学習を始める</button>
              </div>
            </div>
          )
        )}

        <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--rule)" }} className="small muted">
          {user && (me.rank !== null ? `あなたの順位: ${me.rank}位 / ` : "")}この端末の直近{period === "month" ? "30" : "7"}日:{" "}
          <b className="num">{local.count}問</b> / {local.days}日
          {!user && "（ゲストはランキングの対象外です）"}
        </div>
      </div>
    </div>
  );
}
