import { useState } from "react";
import { UserInfo } from "../lib/types";
import { api, ApiError } from "../lib/api";

interface Props {
  onSuccess: (u: UserInfo) => void;
  onGuest: () => void;
}

export function LoginView({ onSuccess, onGuest }: Props) {
  const [tab, setTab] = useState<"known" | "new">("known");
  const [email, setEmail] = useState("");
  const [email2, setEmail2] = useState("");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [claim, setClaim] = useState({ grade: "", klass: "", schoolNo: "", familyName: "" });

  async function sendCode() {
    setErr(null);
    setMsg(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setErr("メールアドレスの形が正しくありません。");
      return;
    }
    if (tab === "new" && (!claim.grade.trim() || !claim.klass || !claim.schoolNo.trim() || !claim.familyName.trim())) {
      setErr("学年・組・出席番号・姓を入力してください。");
      return;
    }
    if (tab === "new" && email !== email2) {
      setErr("メールアドレスが一致しません。");
      return;
    }
    setBusy(true);
    try {
      if (tab === "new") {
        await api.claimStart(claim.grade, claim.klass, claim.schoolNo, claim.familyName, email);
      } else {
        await api.emailStart(email);
      }
      setStage("code");
      setMsg(
        tab === "new"
          ? "仮アカウントを作成しました。メールのコードで確認したあと、学校のChromebookで本人の仮アカウントを選んでください。"
          : "コードを送りました。届かない場合も、登録の有無は画面に出ません。",
      );
    } catch (e) {
      const ae = e as ApiError;
      setErr(ae.message);
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setErr(null);
    setBusy(true);
    try {
      const res = await api.emailVerify(email, code);
      onSuccess(res.user);
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-dialog-content">
      <p className="lede">
        パスワードは不要です。Chromebookから使う方法と、個人端末から仮登録する方法を選べます。
      </p>
      <section className="panel" style={{ marginTop: 12 }} aria-labelledby="chromebook-first">
        <h2 id="chromebook-first">Chromebookを先に使う（おすすめ）</h2>
        <p className="small muted" style={{ marginTop: 8 }}>
          学校のChromebookでは、学校アカウントで自動ログインします。学習後に個人端末でも記録を使いたい場合は、「端末」画面から個人メールアドレスの登録画面を開いて任意登録してください。メール登録をしなくてもChromebookで利用できます。
        </p>
        <ol className="small" style={{ margin: "10px 0 0", paddingLeft: 22 }}>
          <li>学校のChromebookでサイトを開く</li>
          <li>自動ログイン後、「端末」画面から個人メールを登録（任意）</li>
          <li>個人端末では、そのメールに届くコードでログイン</li>
        </ol>
      </section>

      <section style={{ marginTop: 22 }}>
        <h2>個人端末から先に使う</h2>
        <p className="small muted" style={{ marginTop: 6 }}>
          学校のChromebookをまだ使っていない場合は、仮アカウントを登録します。メール確認後は個人端末で学習でき、あとでChromebookから本人の仮アカウントを選ぶと記録が本登録されます。
        </p>
      </section>

      <div className="login-grid" style={{ marginTop: 14 }}>
        <section>
          <h3>個人メールを登録済み</h3>
          <p className="small muted">個人メールにコードを送ります。</p>
          <button className="btn ghost block" aria-pressed={tab === "known"} onClick={() => { setTab("known"); setStage("email"); setErr(null); setMsg(null); setCode(""); }}>
            個人メールでログイン
          </button>
        </section>
        <section>
          <h3>仮アカウントを登録</h3>
          <p className="small muted">学年・組・出席番号・姓を名簿と照合します。</p>
          <button className="btn ghost block" aria-pressed={tab === "new"} onClick={() => { setTab("new"); setStage("email"); setErr(null); setMsg(null); setCode(""); }}>
            仮登録へ進む
          </button>
        </section>
      </div>

      {/* ゲスト入口はフォームより上に置く。下に置くと 390×844 で下タブの裏に潜る */}
      <button className="btn ghost block login-guest" style={{ marginTop: 14 }} onClick={onGuest}>
        ログインせずに試す（記録は残りません）
      </button>

      {err && <div className="notice" style={{ marginTop: 18, borderColor: "var(--shu)", background: "var(--shu-soft)" }}>{err}</div>}
      {msg && <div className="notice" style={{ marginTop: 18 }}>{msg}</div>}

      {stage === "email" ? (
        <div style={{ marginTop: 24 }}>
          {tab === "new" && (
            <p className="small notice" style={{ marginBottom: 14 }}>
              これは仮登録です。学校のChromebookで自分の仮アカウントを選ぶと、学習記録が本登録アカウントにまとまります。
            </p>
          )}
          {tab === "new" && (
            <div className="form-row" style={{ marginBottom: 12 }}>
              <label className="grow">
                <span className="label">学年</span>
                <input className="input" value={claim.grade} onChange={(e) => setClaim({ ...claim, grade: e.target.value })} placeholder="例: 3" inputMode="numeric" />
              </label>
              <label className="grow">
                <span className="label">組</span>
                <select className="input" value={claim.klass} onChange={(e) => setClaim({ ...claim, klass: e.target.value })}>
                  <option value="">選択</option>
                  {["1", "2", "3", "4"].map((k) => <option key={k} value={k}>{k}組</option>)}
                </select>
              </label>
              <label className="grow">
                <span className="label">出席番号</span>
                <input className="input" value={claim.schoolNo} onChange={(e) => setClaim({ ...claim, schoolNo: e.target.value })} placeholder="例: 28" inputMode="numeric" />
              </label>
              <label className="grow">
                <span className="label">姓</span>
                <input className="input" value={claim.familyName} onChange={(e) => setClaim({ ...claim, familyName: e.target.value })} placeholder="例: 古泉" />
              </label>
            </div>
          )}
          {tab === "new" && (
            <p className="tiny muted" style={{ marginBottom: 12 }}>
              出席番号は名簿の学籍番号順に1から数えた番号です。学籍番号（例: 24041）でも照合できます。わからない場合は先生に確認してください。
            </p>
          )}
          <label className="field" style={{ display: "block" }}>
            <span className="label">個人メール</span>
            <input
              className="input"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </label>
          {tab === "new" && (
            <label className="field" style={{ display: "block" }}>
              <span className="label">個人メール（確認のためもう一度）</span>
              <input className="input" type="email" value={email2} onChange={(e) => setEmail2(e.target.value)} />
            </label>
          )}
          <button id="send-code" className="btn" onClick={() => void sendCode()} disabled={busy}>
            {busy ? "送信中…" : tab === "new" ? "仮登録してコードを送る" : "ログインコードを送る"}
          </button>
          <p className="tiny muted" style={{ marginTop: 10 }}>
            コードは10分間・1回だけ有効です。Chromebookから先に使う場合は、この仮登録フォームではなく学校アカウントの自動ログインを利用してください。
          </p>
        </div>
      ) : (
        <div style={{ marginTop: 24 }}>
          <h3>{tab === "new" ? "仮登録メールの確認" : "ログインコードの確認"}</h3>
          <label className="field" style={{ display: "block" }}>
            <span className="label">6桁のコード</span>
            <input
              className="input code-input"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              placeholder="000000"
              autoFocus
            />
          </label>
          <button id="login-submit" className="btn" onClick={() => void verify()} disabled={busy || code.length !== 6}>
            {busy ? "確認中…" : "ログイン"}
          </button>
          <button className="btn-link small" style={{ marginLeft: 14 }} onClick={() => { setStage("email"); setErr(null); setMsg(null); setCode(""); }}>
            メールを入れ直す
          </button>
          <p className="tiny muted" style={{ marginTop: 12 }}>コードは10分間・1回だけ有効です。</p>
        </div>
      )}

    </div>
  );
}
