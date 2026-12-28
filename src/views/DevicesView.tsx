import { useEffect, useRef, useState } from "react";
import { AccountInfo, AppData, DeviceInfo, UserInfo } from "../lib/types";
import { TERMS_BODY } from "./ConsentView";
import { api } from "../lib/api";
import { displayName, formatClass } from "../lib/display";

interface Props {
  user: UserInfo | null;
  account: AccountInfo | null;
  onAccountChange: (a: AccountInfo) => void;
  onUserPatch: (patch: Partial<UserInfo>) => void;
  onDeleted: () => void;
  data: AppData;
  online: boolean;
  onClearLocal: () => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  onResetLearning: () => void;
  onLogout: () => void;
  onLogin: () => void;
}

interface Claim {
  id: string;
  grade: string;
  klass: string;
  name: string;
  emailMasked: string;
}

export function DevicesView({ user, account, onAccountChange, onUserPatch, onDeleted, data, online, onClearLocal, onExportBackup, onImportBackup, onResetLearning, onLogout, onLogin }: Props) {
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const backupInput = useRef<HTMLInputElement | null>(null);

  // 個人メールの登録（10.2 / A5）
  const [email, setEmail] = useState("");
  const [email2, setEmail2] = useState("");
  const [mailBusy, setMailBusy] = useState(false);
  const [mailNotice, setMailNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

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
    setMailNotice(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setMailNotice({ kind: "err", text: "メールアドレスの形が正しくありません。" });
      return;
    }
    if (email !== email2) {
      setMailNotice({ kind: "err", text: "メールアドレスが一致しません。" });
      return;
    }
    setMailBusy(true);
    try {
      await api.linkRegister(email, email2);
      setMailNotice({
        kind: "ok",
        text: "個人メールを登録しました。Chromebookからコードは送信していません。自宅の端末でこのメールからログインすると、確認コードが届きます。",
      });
      setMsg("個人メールを登録しました。Chromebookからコードは送信していません。自宅の端末でこのメールからログインすると、確認コードが届きます。");
      setEmail("");
      setEmail2("");
    } catch (e) {
      setMailNotice({ kind: "err", text: (e as Error).message });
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

  useEffect(() => {
    if (user?.status === "active") void loadClaims();
    else setClaims(null);
  }, [user?.id, user?.status]);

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

  // ── ニックネーム・ランキング参加・研究への協力・アカウント削除（4.5 / 11.5 / 11.7）──
  const [nick, setNick] = useState(user?.nickname ?? "");
  useEffect(() => setNick(user?.nickname ?? ""), [user?.nickname]);
  const [accBusy, setAccBusy] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [delText, setDelText] = useState("");

  async function patchMe(body: Parameters<typeof api.updateMe>[0], ok: string) {
    setErr(null);
    setMsg(null);
    setAccBusy(true);
    try {
      const r = await api.updateMe(body);
      onUserPatch({ nickname: r.nickname, rankOptIn: r.rankOptIn });
      onAccountChange(r.account);
      setMsg(ok);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setAccBusy(false);
    }
  }

  async function deleteAccount() {
    if (delText !== "削除") return;
    if (!window.confirm("アカウントと学習記録をすぐに削除します。元に戻せません。本当に削除しますか？")) return;
    setAccBusy(true);
    try {
      await api.deleteMe();
      onDeleted();
    } catch (e) {
      setErr((e as Error).message);
      setAccBusy(false);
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
      {msg && <div className="notice" style={{ marginTop: 16, background: "var(--matcha-soft, #eef5f0)" }}>{msg}</div>}

      <div className="panel" style={{ marginTop: 22 }}>
        <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
          <h3>いまの状態</h3>
          <span className={`badge ${online ? "sync" : "local"}`}>{online ? "オンライン" : "オフライン"}</span>
        </div>
        <dl className="state-dl" style={{ display: "grid", gap: "10px 16px", margin: "16px 0 0", fontSize: 14 }}>
          <dt className="muted">アカウント</dt>
          <dd style={{ margin: 0 }}>{user ? `${displayName(user)}（${formatClass(user.grade, user.klass)}）` : "ゲスト（記録はこの端末のみ）"}</dd>
          <dt className="muted">未送信の解答</dt>
          <dd style={{ margin: 0 }} className="num">{data.queue.length}件</dd>
          <dt className="muted">中断中のセット</dt>
          <dd style={{ margin: 0 }}>{data.activeSession ? `${data.activeSession.size}問セット（続きから再開できます）` : "なし"}</dd>
          <dt className="muted">端末内データ</dt>
          <dd style={{ margin: 0 }}>未送信の解答、設定、学習履歴を保存します。ログイン中は学習記録の一部がサーバーと同期されます。</dd>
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

      <div className="panel" style={{ marginTop: 18 }}>
        <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
          <h3>学習データのバックアップ</h3>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          学習設定、進捗、要復習の星を JSON ファイルに保存・復元できます。
        </p>
        <div className="data-btns" style={{ marginTop: 12 }}>
          <button className="btn ghost" onClick={onExportBackup}>バックアップを保存</button>
          <button className="btn ghost" onClick={() => backupInput.current?.click()}>バックアップを読み込む</button>
        </div>
        <input
          ref={backupInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) onImportBackup(file);
            event.currentTarget.value = "";
          }}
        />
        <div className="sheet-group" style={{ marginTop: 18 }}>
          <span className="label">学習履歴</span>
          <button className="sheet-link danger" onClick={onResetLearning}>
            学習履歴をリセット（進捗と要復習の星）
          </button>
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


      {user && (
        <div className="panel" style={{ marginTop: 18 }} id="account-panel">
          <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
            <h3>ランキングとプライバシー</h3>
          </div>
          <label style={{ display: "block", marginTop: 12 }}>
            <span className="label">ランキング用ニックネーム（12文字まで）</span>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="input grow" id="nickname" value={nick} maxLength={12} onChange={(e) => setNick(e.target.value)} placeholder="例: ほし" />
              <button className="btn" disabled={accBusy || nick.trim() === (user.nickname ?? "")} onClick={() => void patchMe({ nickname: nick.trim() === "" ? null : nick.trim() }, "ニックネームを保存しました")}>保存</button>
            </div>
            <span className="tiny muted">本名・学籍番号と分かるもの、不適切な語は使えません。教員が変更・非表示にすることがあります。</span>
          </label>
          <button
            type="button"
            className="toggle-row"
            role="switch"
            aria-checked={user.rankOptIn}
            id="rank-optin"
            disabled={accBusy || user.status !== "active"}
            onClick={() => void patchMe({ rankOptIn: !user.rankOptIn }, !user.rankOptIn ? "個人ランキングに参加します" : "個人ランキングへの参加をやめました")}
          >
            <span className="toggle-text">
              <span className="toggle-title">個人ランキングに参加する（初期はオフ）</span>
              <span className="tiny muted">
                {user.status !== "active"
                  ? "仮アカウントは参加できません。学校のChromebookで「自分です」を選ぶと使えます。"
                  : "ニックネームで上位10名と自分の順位が表示されます。クラス対抗には、参加しなくても数えられます。"}
              </span>
            </span>
            <span className="switch" aria-hidden="true"><span className="knob" /></span>
          </button>
          {account && (
            <>
              <button
                type="button"
                className="toggle-row"
                role="switch"
                aria-checked={account.researchConsent}
                id="research-consent"
                disabled={accBusy || user.status !== "active"}
                onClick={() => void patchMe({ researchConsent: !account.researchConsent }, !account.researchConsent ? "研究への協力に同意しました" : "同意を撤回しました")}
              >
                <span className="toggle-text">
                  <span className="toggle-title">学習記録を、個人が分からない形にして教育研究に使うことに同意する（任意）</span>
                  <span className="tiny muted">
                    いつでも撤回できます。すでに書き出し・公表したものは取り消せません。未成年の場合は保護者の同意が必要です。
                    {account.consentAt ? `（${account.researchConsent ? "同意" : "不同意"}：${account.consentAt.slice(0, 10)}）` : ""}
                  </span>
                </span>
                <span className="switch" aria-hidden="true"><span className="knob" /></span>
              </button>
              <div style={{ marginTop: 14 }}>
                <button className="btn-link small" aria-expanded={showTerms} onClick={() => setShowTerms((v) => !v)}>
                  {showTerms ? "利用規約を閉じる" : "利用規約・データの扱いを確認する"}
                </button>
                <span className="tiny muted" style={{ marginLeft: 10 }}>
                  同意した版：{account.termsVersion ?? "—"}{account.termsAt ? `（${account.termsAt.slice(0, 10)}）` : ""}
                </span>
                {showTerms && <div className="terms-body">{TERMS_BODY}</div>}
              </div>
            </>
          )}
          {user.role === "student" && (
            <div style={{ marginTop: 20, paddingTop: 14, borderTop: "1px solid var(--rule)" }}>
              <h3 style={{ margin: 0 }}>アカウントの削除（同意の撤回）</h3>
              <p className="small muted" style={{ margin: "8px 0" }}>
                アカウントと学習記録、登録した個人メールをすぐに削除します。元に戻せません。続けるには「削除」と入力してください。
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                <input className="input grow" id="delete-confirm" value={delText} onChange={(e) => setDelText(e.target.value)} placeholder="削除" aria-label="確認のため「削除」と入力" />
                <button className="btn ghost" id="delete-account" disabled={accBusy || delText !== "削除"} onClick={() => void deleteAccount()}>削除する</button>
              </div>
            </div>
          )}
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
          {mailNotice && (
            <div
              className="notice"
              role="status"
              style={{
                marginTop: 12,
                borderColor: mailNotice.kind === "err" ? "var(--shu)" : undefined,
                background: mailNotice.kind === "err" ? "var(--shu-soft)" : "var(--matcha-soft, #eef5f0)",
              }}
            >
              {mailNotice.text}
            </div>
          )}
        </div>
      )}

      {isSchoolUser && (
        <div className="panel" style={{ marginTop: 18 }}>
          <div className="rule-head" style={{ borderBottomWidth: 1, borderColor: "var(--rule)" }}>
            <h3>仮アカウントの確認</h3>
            <span className="tiny muted">個人の端末を先に使った場合</span>
          </div>
          <p className="small muted" style={{ marginTop: 10 }}>
            個人の端末で先に使い、学年・組・番号・姓が名簿と一致した仮アカウントがあると、ここに表示されます。本人なら「自分です」を選んで記録をまとめます。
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
                {c.name}（{formatClass(c.grade, c.klass)}）<br />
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
