import { useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";

interface ClassRow {
  klass: string;
  students: number;
  activeWeek: number;
  weakItems: Array<{ label: string; wrong: number }>;
}

interface DiffSummary {
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  answerChanged: number;
  samples: { added: string[]; changed: string[]; removed: string[] };
}

const DEMO: ClassRow[] = [
  { klass: "3-1", students: 32, activeWeek: 26, weakItems: [{ label: "曖昧 / 亜流", wrong: 18 }, { label: "催告 / 催促", wrong: 14 }, { label: "慣例 / 慣習", wrong: 11 }] },
  { klass: "3-2", students: 31, activeWeek: 21, weakItems: [{ label: "顕著 / 顕著", wrong: 16 }, { label: "解釈 / 解釈", wrong: 10 }, { label: "抽選 / 抽選", wrong: 9 }] },
];

const SAMPLE = `{
  "book": {
    "id": "eng-sample-1",
    "subject": "english",
    "kind": "wordbook",
    "title": "英単語 テスト",
    "items": [
      { "no": 1, "prompt": "achieve", "answer": "達成する", "pos": "動詞" },
      { "no": 2, "prompt": "ancient", "answer": "古代の", "pos": "形容詞" }
    ]
  }
}`;

function ResultBlock({ summary, committed }: { summary: DiffSummary; committed: boolean }) {
  return (
    <div className="notice" style={{ marginTop: 12 }}>
      <strong>{committed ? "取り込みました。" : "差分を確認してください（まだ保存していません）。"}</strong>
      <div className="small" style={{ marginTop: 6 }}>
        追加 {summary.added} 件 ／ 変更 {summary.changed} 件 ／ 削除 {summary.removed} 件 ／ 変化なし {summary.unchanged} 件
        {summary.answerChanged > 0 && <> ／ 答えだけ変更 {summary.answerChanged} 件（学習状態は引き継ぎます）</>}
      </div>
      {summary.samples.added.length > 0 && <div className="small muted">追加: {summary.samples.added.join("、")}</div>}
      {summary.samples.changed.length > 0 && <div className="small muted">変更: {summary.samples.changed.join("、")}</div>}
      {summary.samples.removed.length > 0 && <div className="small muted">削除: {summary.samples.removed.join("、")}</div>}
    </div>
  );
}

export function TeacherView() {
  const [rows, setRows] = useState<ClassRow[]>(DEMO);
  const [live, setLive] = useState(false);

  // 教材の取込（M1/M2/M4）
  const [text, setText] = useState(SAMPLE);
  const [summary, setSummary] = useState<DiffSummary | null>(null);
  const [committed, setCommitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, unknown> | null>(null);

  // 監査ログ（T1）。集計を見るとその記録が監査ログに入るので、
  // 先に集計を取り、そのあとで監査ログを読む（順序を逆にすると自分の操作が一覧に出ない）
  const [audit, setAudit] = useState<Array<{ id: string; action: string; targetId: string | null; actor: string; createdAt: string }>>([]);
  const [auditErr, setAuditErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch("/api/analytics/class");
        const j = r.ok ? ((await r.json()) as { ok?: boolean; data?: { classes?: ClassRow[] } }) : null;
        if (!cancelled && j?.ok && Array.isArray(j.data?.classes) && j.data.classes.length > 0) {
          setRows(j.data.classes);
          setLive(true);
        }
      } catch {
        /* オフラインでも下の監査ログは読む */
      }
      try {
        const r = await api.audit(100);
        if (!cancelled) setAudit(r.entries ?? []);
      } catch (e) {
        if (!cancelled) setAuditErr(e instanceof ApiError && e.status === 403 ? "監査ログは教員だけが見られます。" : "監査ログを取得できませんでした。");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function parse(): Record<string, unknown> | null {
    setErr(null);
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      return parsed;
    } catch {
      setErr("JSON として読めません。かっことカンマを確認してください。");
      return null;
    }
  }

  async function preview() {
    const body = parse();
    if (!body) return;
    setBusy(true);
    setCommitted(false);
    try {
      const r = await api.importBook({ ...body, mode: "preview" });
      setSummary(r.summary);
      setPending(body);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "確認に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!pending) return;
    if (!window.confirm("この内容で教材を取り込みます。よろしいですか？（利用者へお知らせが1件届きます）")) return;
    setBusy(true);
    try {
      const r = await api.importBook({ ...pending, mode: "commit" });
      setSummary(r.summary);
      setCommitted(true);
      setPending(null);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "取込に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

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
        <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
          <h3>教材を取り込む</h3>
          <span className="tiny muted">確認してから保存</span>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          英単語・漢字の教材を貼り付けてください。まず差分（追加・変更・削除）を出し、確認してから保存します。
          英単語の選択肢は取り込み時に作っておきます。再取込では語番号で照合し、学習の記録は引き継ぎます。
        </p>
        <textarea
          className="input mono"
          rows={10}
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSummary(null);
            setPending(null);
          }}
        />
        {err && <div className="notice" style={{ marginTop: 10 }}>{err}</div>}
        <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
          <button id="import-preview" className="btn ghost" onClick={() => void preview()} disabled={busy}>
            {busy && !pending ? "確認中…" : "差分を確認"}
          </button>
          <button id="import-commit" className="btn" onClick={() => void commit()} disabled={busy || !pending}>
            {busy && pending ? "取り込み中…" : "この内容で取り込む"}
          </button>
        </div>
        {summary && <ResultBlock summary={summary} committed={committed} />}
      </div>

      <div className="panel" style={{ marginTop: 18 }}>
        <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
          <h3>閲覧の記録（監査ログ）</h3>
          <span className="tiny muted">直近100件</span>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          個人の記録の閲覧・書き出し・承認、教材の更新などの操作を記録しています。定期的に確認してください。
        </p>
        {auditErr && <div className="notice" style={{ marginTop: 10 }}>{auditErr}</div>}
        {audit.length === 0 && !auditErr && <p className="small muted" style={{ marginTop: 10 }}>記録はまだありません。</p>}
        {audit.length > 0 && (
          <table className="wrong-table" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th style={{ width: 160 }}>日時</th>
                <th>操作</th>
                <th>実行者</th>
                <th>対象</th>
              </tr>
            </thead>
            <tbody>
              {audit.slice(0, 20).map((a) => (
                <tr key={a.id}>
                  <td className="small muted">{a.createdAt.replace("T", " ").slice(0, 16)}</td>
                  <td>{auditLabel(a.action)}</td>
                  <td>{a.actor}</td>
                  <td className="small muted">{a.targetId ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel" style={{ marginTop: 18 }}>
        <h3>お知らせを送る</h3>
        <p className="small muted">お知らせの送信は公開時に接続します（P2）。</p>
        <textarea className="input" rows={3} placeholder="例: 明日の小テストは p.97〜100 から出ます。" disabled />
        <button className="btn" style={{ marginTop: 10 }} disabled>送信（公開時）</button>
      </div>
    </div>
  );
}

/** 監査ログの action を日本語にする */
function auditLabel(action: string): string {
  const map: Record<string, string> = {
    class_analytics: "クラスの集計を見た",
    claims_list: "仮アカウントの一覧を見た",
    claim_merge: "仮アカウントを統合した",
    claim_discard: "仮アカウントを破棄した",
    book_import: "教材を取り込んだ",
  };
  return map[action] ?? action;
}
