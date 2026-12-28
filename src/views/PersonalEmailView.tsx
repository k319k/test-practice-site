import { useState } from "react";
import { UserInfo } from "../lib/types";
import { api } from "../lib/api";
import { IconArrowLeft } from "../components/Icons";

interface Props {
  user: UserInfo | null;
  onBack: () => void;
  onLogin: () => void;
}

/** 個人メールの登録（10.2 / A5）。端末画面から切り離した専用画面 */
export function PersonalEmailView({ user, onBack, onLogin }: Props) {
  const [email, setEmail] = useState("");
  const [email2, setEmail2] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  async function register() {
    setNotice(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setNotice({ kind: "err", text: "メールアドレスの形が正しくありません。" });
      return;
    }
    if (email !== email2) {
      setNotice({ kind: "err", text: "メールアドレスが一致しません。" });
      return;
    }
    setBusy(true);
    try {
      await api.linkRegister(email, email2);
      setNotice({
        kind: "ok",
        text: "個人メールを登録しました。学校のChromebookからコードは送信していません。自宅の端末で、このメールアドレスに届く6桁のコードを使ってログインできます。",
      });
      setEmail("");
      setEmail2("");
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page page-narrow" id="personal-email">
      <button className="page-back" onClick={onBack}>
        <IconArrowLeft size={16} /> 端末とデータへ戻る
      </button>
      <div className="kicker">個人の端末でも使う</div>
      <h1>個人メールの登録</h1>
      <p className="lede">
        自宅の端末では、ここで登録した個人メールに届く6桁のコードでログインします。学校でメールを受け取る必要はありません。
      </p>

      {!user || user.status !== "active" ? (
        <div className="panel" style={{ marginTop: 18 }}>
          <p className="small muted">
            {user
              ? "仮アカウントでは個人メールを登録できません。学校のChromebookで「自分です」を選んで本登録にしてから登録してください。"
              : "個人メールの登録には、学校のChromebookで学校アカウントにログインする必要があります。"}
          </p>
          {!user && (
            <button className="btn" style={{ marginTop: 12 }} onClick={onLogin}>ログインする</button>
          )}
        </div>
      ) : (
        <div className="panel" style={{ marginTop: 18 }}>
          <div className="form-row">
            <label className="grow">
              <span className="label">個人メール</span>
              <input
                className="input"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setNotice(null); }}
                placeholder="you@example.com"
              />
            </label>
            <label className="grow">
              <span className="label">個人メール（確認）</span>
              <input
                className="input"
                type="email"
                value={email2}
                onChange={(e) => { setEmail2(e.target.value); setNotice(null); }}
                placeholder="you@example.com"
              />
            </label>
          </div>
          <button id="link-email" className="btn" style={{ marginTop: 14 }} onClick={() => void register()} disabled={busy}>
            {busy ? "登録中…" : "個人メールを登録する"}
          </button>
          {notice && (
            <div
              className="notice"
              role="status"
              style={{
                marginTop: 14,
                borderColor: notice.kind === "err" ? "var(--shu)" : undefined,
                background: notice.kind === "err" ? "var(--shu-soft)" : "var(--matcha-soft, #eef5f0)",
              }}
            >
              {notice.text}
            </div>
          )}
          <ol className="small muted" style={{ margin: "18px 0 0", paddingLeft: 22, lineHeight: 1.8 }}>
            <li>学校のChromebookでこの画面を開き、個人メールを登録する</li>
            <li>自宅の端末でログイン画面を開き、「個人メールでログイン」を選ぶ</li>
            <li>登録したメールに届く6桁のコードを入力する</li>
          </ol>
          <p className="tiny muted" style={{ marginTop: 12 }}>
            本名や学校のメールではなく、自分が普段使える個人メールを登録してください。登録し直すと、以前のメールではログインできなくなります。
          </p>
        </div>
      )}
    </div>
  );
}
