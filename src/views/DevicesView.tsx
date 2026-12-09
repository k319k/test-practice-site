import { useEffect, useState } from "react";
import { AppData, DeviceInfo, UserInfo } from "../lib/types";
import { api } from "../lib/api";

interface Props {
  user: UserInfo | null;
  data: AppData;
  online: boolean;
  onClearLocal: () => void;
  onLogout: () => void;
  onLogin: () => void;
}

export function DevicesView({ user, data, online, onClearLocal, onLogout, onLogin }: Props) {
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    api
      .bootstrap()
      .then((r) => setDevices(r.devices ?? []))
      .catch((e: Error) => setErr(e.message))
      .finally(() => setLoading(false));
  }, [user]);

  async function revoke(id: string) {
    if (!window.confirm("この端末を解除します。次の操作からログインが必要になります。")) return;
    try {
      await api.revokeDevice(id);
      setDevices((ds) => ds.filter((d) => d.id !== id));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <div className="page page-narrow">
      <div className="kicker">端末とデータ</div>
      <h1>この端末の記録</h1>
      <p className="lede">
        未送信の解答はこの端末に残ります。別の利用者に切り替えるときは、端末のデータを消してください。
      </p>

      {err && <div className="notice" style={{ marginTop: 16 }}>{err}</div>}

      <div className="panel" style={{ marginTop: 22 }}>
        <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
          <h3>いまの状態</h3>
          <span className={`badge ${online ? "sync" : "local"}`}>{online ? "オンライン" : "オフライン"}</span>
        </div>
        <dl style={{ display: "grid", gridTemplateColumns: "140px 1fr", gap: "10px 16px", margin: "16px 0 0", fontSize: 14 }}>
          <dt className="muted">アカウント</dt>
          <dd style={{ margin: 0 }}>{user ? `${user.nickname ?? user.name}（${user.grade ?? ""}${user.klass ?? ""}）` : "ゲスト（記録はこの端末のみ）"}</dd>
          <dt className="muted">未送信の解答</dt>
          <dd style={{ margin: 0 }} className="num">{data.queue.length}件</dd>
          <dt className="muted">中断中のセット</dt>
          <dd style={{ margin: 0 }}>{data.activeSession ? `${data.activeSession.size}問セット（続きから再開できます）` : "なし"}</dd>
          <dt className="muted">端末内データ</dt>
          <dd style={{ margin: 0 }}>未送信キュー、学習中のセット、設定のみ。成績そのものは保存しません。</dd>
        </dl>
        <div style={{ display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap" }}>
          {user ? (
            <>
              <button className="btn ghost" onClick={onClearLocal}>端末のデータを消す</button>
              <button className="btn ghost" onClick={onLogout}>ログアウト</button>
            </>
          ) : (
            <button className="btn" onClick={onLogin}>ログインして記録を残す</button>
          )}
        </div>
      </div>

      {user && (
        <div className="panel" style={{ marginTop: 18 }}>
          <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
            <h3>ログイン中の端末</h3>
            <span className="tiny muted">最大5台</span>
          </div>
          {loading && <p className="small muted">読み込み中…</p>}
          {!loading && devices.length === 0 && <p className="small muted">端末の一覧を取得できませんでした。</p>}
          {devices.map((d) => (
            <div key={d.id} className="mastery-row" style={{ gridTemplateColumns: "1fr auto" }}>
              <span>
                {d.deviceName} {d.current && <span className="badge sync">この端末</span>}
                <br />
                <span className="tiny muted">最終利用 {new Date(d.lastSeenAt).toLocaleString("ja-JP")}</span>
              </span>
              {!d.current && (
                <button className="btn-link small" onClick={() => void revoke(d.id)}>
                  解除
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
