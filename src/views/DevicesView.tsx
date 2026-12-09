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
  sound: boolean;
  onToggleSound: () => void;
}

interface Claim {
  id: string;
  grade: string;
  klass: string;
  name: string;
  emailMasked: string;
}

export function DevicesView({ user, data, online, onClearLocal, onLogout, onLogin, sound, onToggleSound }: Props) {
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // 個人メールの登録（10.2 / A5）
  const [email, setEmail] = useState("");
  const [email2, setEmail2] = useState("");
  const [mailBusy, setMailBusy] = useState(false);

  // 仮アカウントの確認（10.3 / A6）
  const [claims, setClaims] = useState<Claim[] | null>(null);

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

  async function registerEmail() {
    setErr(null);
    setMsg(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setErr("メールアドレスの形が正しくありません。");
      return;
    }
    if (email !== email2) {
      setErr("メールアドレスが一致しません。");
      return;
    }
    setMailBusy(true);
    try {
      await api.linkRegister(email, email2);
      setMsg("個人メールを登録しました。自宅の端末で、届いた6桁のコードを入力すると同じ記録が使えます。");
      setEmail("");
      setEmail2("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setMailBusy(false);
    }
  }

  async function loadClaims() {
    setErr(null);
    try {
      const r = await api.claims();
      setClaims(r.claims);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function resolve(id: string, merge: boolean) {
    const q = merge
      ? "この仮アカウントの記録を、いまのアカウントにまとめます。よろしいですか？"
      : "この仮アカウントを破棄します。元に戻せません。よろしいですか？";
    if (!window.confirm(q)) return;
    try {
      await api.resolveClaim(id, merge);
      setClaims((cs) => (cs ? cs.filter((c) => c.id !== id) : cs));
      setMsg(merge ? "記録をまとめました。" : "仮アカウントを破棄しました。");
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const isSchoolUser = user?.status === "active";

  return (
    <div className="page page-narrow">
      <div className="kicker">端末とデータ</div>
      <h1>この端末の記録</h1>
      <p className="lede">
        未送信の解答はこの端末に残ります。別の利用者に切り替えるときは、端末のデータを消してください。
      </p>

      {err && <div className="notice" style={{ marginTop: 16 }}>{err}</div>}
      {msg && <div className="notice" style={{ marginTop: 16, background: "var(--matcha-soft, #eef5f0)" }}>{msg}</div>}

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
          <dt className="muted">正解の音</dt>
          <dd style={{ margin: 0 }}>
            <button className="btn ghost" onClick={onToggleSound} aria-pressed={sound}>
              音 {sound ? "オン" : "オフ"}
            </button>
          </dd>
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

      {isSchoolUser && (
        <div className="panel" style={{ marginTop: 18 }}>
          <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
            <h3>個人の端末でも使う</h3>
            <span className="tiny muted">個人メールの登録</span>
          </div>
          <p className="small muted" style={{ marginTop: 10 }}>
            自宅の端末では、ここで登録した個人メールに届く6桁のコードでログインします。学校でメールを受け取る必要はありません。
          </p>
          <div className="form-row" style={{ marginTop: 12 }}>
            <label className="grow">
              <span className="label">個人メール</span>
              <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </label>
            <label className="grow">
              <span className="label">個人メール（確認）</span>
              <input className="input" type="email" value={email2} onChange={(e) => setEmail2(e.target.value)} />
            </label>
          </div>
          <button id="link-email" className="btn" style={{ marginTop: 12 }} onClick={() => void registerEmail()} disabled={mailBusy}>
            {mailBusy ? "登録中…" : "個人メールを登録する"}
          </button>
        </div>
      )}

      {isSchoolUser && (
        <div className="panel" style={{ marginTop: 18 }}>
          <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
            <h3>仮アカウントの確認</h3>
            <span className="tiny muted">個人の端末を先に使った場合</span>
          </div>
          <p className="small muted" style={{ marginTop: 10 }}>
            個人の端末で先に使い、学籍番号と姓が名簿と一致した仮アカウントがあると、ここに表示されます。本人なら記録をまとめられます。
          </p>
          <button className="btn ghost" style={{ marginTop: 12 }} onClick={() => void loadClaims()}>
            仮アカウントを探す
          </button>
          {claims !== null && claims.length === 0 && (
            <p className="small muted" style={{ marginTop: 12 }}>本人宛ての仮アカウントはありません。</p>
          )}
          {claims?.map((c) => (
            <div key={c.id} className="mastery-row" style={{ gridTemplateColumns: "1fr auto", alignItems: "center" }}>
              <span>
                {c.name}（{c.grade}-{c.klass}）<br />
                <span className="tiny muted">{c.emailMasked}</span>
              </span>
              <span style={{ display: "flex", gap: 10 }}>
                <button className="btn-link small" onClick={() => void resolve(c.id, true)}>自分です</button>
                <button className="btn-link small" onClick={() => void resolve(c.id, false)}>違います</button>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
