import { useEffect, useState } from "react";
import { AppData, DailyLog, UserInfo } from "../lib/types";
import { api } from "../lib/api";
import { periodCount, todayKey } from "../lib/store";

interface Props {
  online: boolean;
  user: UserInfo | null;
  localDaily: Record<string, DailyLog>;
}

export function RankingView({ online, user, localDaily }: Props) {
  const [tab, setTab] = useState<"class" | "personal">("class");
  const [rows, setRows] = useState<Array<{ klass: string; avg: number }>>([]);
  const [personal, setPersonal] = useState<Array<{ nickname: string; count: number }>>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .ranking()
      .then((r) => {
        setRows(r.classRanking ?? []);
        setPersonal(r.personal ?? []);
      })
      .catch((e: Error) => setErr(e.message))
      .finally(() => setLoading(false));
  }, []);

  // サーバが空でも、この端末の学習量は表示する
  const local = periodCount({ daily: localDaily } as AppData, 7);

  return (
    <div className="page page-narrow">
      <div className="kicker">ランキング</div>
      <h1>学習量ランキング</h1>
      <p className="lede">
        初回で正解した数で競います（再出題・自作テスト・1.2秒未満の解答は含めません）。成績や評価には使いません。
      </p>

      <div className="seg" style={{ marginTop: 20 }} role="group" aria-label="ランキングの種類">
        <button aria-pressed={tab === "class"} onClick={() => setTab("class")}>クラス対抗</button>
        <button aria-pressed={tab === "personal"} onClick={() => setTab("personal")}>個人</button>
      </div>

      {!online && <div className="notice" style={{ marginTop: 16 }}>オフラインのため、いまはこの端末の記録だけ表示しています。</div>}
      {err && online && <div className="notice" style={{ marginTop: 16 }}>ランキングを取得できませんでした。時間をおいて開いてください。</div>}

      <div className="panel" style={{ marginTop: 18 }}>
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
                    <td className="num">{r.avg.toFixed(1)}問</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="small muted">まだクラスの集計がありません（1時間ごとに更新）。</p>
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
            <p className="small muted">参加者はまだいません。個人ランキングは設定で参加した人だけ表示されます。</p>
          )
        )}

        <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--rule)" }} className="small muted">
          この端末の直近7日: <b className="num">{local.count}問</b> / {local.days}日
          {!user && "（ゲストはランキングの対象外です）"}
        </div>
      </div>
    </div>
  );
}
