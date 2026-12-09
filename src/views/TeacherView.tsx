import { useEffect, useState } from "react";
import { api } from "../lib/api";

interface ClassRow {
  klass: string;
  students: number;
  activeWeek: number;
  weakItems: Array<{ label: string; wrong: number }>;
}

const DEMO: ClassRow[] = [
  { klass: "3-1", students: 32, activeWeek: 26, weakItems: [{ label: "曖昧 / 亜流", wrong: 18 }, { label: "催告 / 催促", wrong: 14 }, { label: "慣例 / 慣習", wrong: 11 }] },
  { klass: "3-2", students: 31, activeWeek: 21, weakItems: [{ label: "顕著 / 顕著", wrong: 16 }, { label: "解釈 / 解釈", wrong: 10 }, { label: "抽選 / 抽選", wrong: 9 }] },
];

export function TeacherView() {
  const [rows, setRows] = useState<ClassRow[]>(DEMO);
  const [live, setLive] = useState(false);

  useEffect(() => {
    fetch("/api/analytics/class")
      .then((r) => (r.ok ? (r.json() as Promise<{ ok?: boolean; data?: { classes?: ClassRow[] } }>) : Promise.resolve(null)))
      .then((j: { ok?: boolean; data?: { classes?: ClassRow[] } } | null) => {
        if (j && j.ok && Array.isArray(j.data?.classes) && j.data.classes.length > 0) {
          setRows(j.data.classes);
          setLive(true);
        }
      })
      .catch(() => undefined);
  }, []);

  return (
    <div className="page">
      <div className="kicker">教員・管理者</div>
      <h1>クラスの状況</h1>
      <p className="lede">個人の記録の閲覧は監査ログに残ります。ランキングや評価には使いません。</p>
      {!live && <div className="notice" style={{ marginTop: 16 }}>いまはサンプル表示です（APIのクラス集計が空のため）。</div>}

      <div className="panel" style={{ marginTop: 22 }}>
        <table className="wrong-table">
          <thead>
            <tr>
              <th>クラス</th>
              <th>人数</th>
              <th>今週 学習した人</th>
              <th>よく間違える項目</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.klass}>
                <td style={{ fontWeight: 600 }}>{r.klass}</td>
                <td className="num">{r.students}</td>
                <td className="num">{r.activeWeek}</td>
                <td>
                  {r.weakItems.map((w) => (
                    <div key={w.label} className="small">
                      {w.label} <span className="muted num">×{w.wrong}</span>
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel" style={{ marginTop: 18 }}>
        <h3>お知らせを送る</h3>
        <p className="small muted">P1では送信APIの入口のみ。送信前の確認と監査ログは公開時に接続します。</p>
        <textarea className="input" rows={3} placeholder="例: 明日の小テストは p.97〜100 から出ます。" disabled />
        <button className="btn" style={{ marginTop: 10 }} disabled>送信（公開時）</button>
      </div>
    </div>
  );
}
