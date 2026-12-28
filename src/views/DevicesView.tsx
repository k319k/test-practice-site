import { useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Download,
  FileText,
  LogIn,
  LogOut,
  Mail,
  MonitorSmartphone,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  User,
  Wifi,
  WifiOff,
} from "lucide-react";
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
  onOpenEmailRegister: () => void;
}

interface Claim {
  id: string;
  grade: string;
  klass: string;
  name: string;
  emailMasked: string;
}

type Area = "devices" | "privacy" | "claims" | "delete";
interface Flash {
  kind: "ok" | "err";
  text: string;
  area: Area;
}

function FlashNote({ flash, area }: { flash: Flash | null; area: Area }) {
  if (!flash || flash.area !== area) return null;
  const Icon = flash.kind === "ok" ? CircleCheck : CircleAlert;
  return (
    <div className={`dev-flash ${flash.kind}`} role={flash.kind === "ok" ? "status" : "alert"}>
      <Icon size={18} aria-hidden="true" />
      <span>{flash.text}</span>
    </div>
  );
}

export function DevicesView({ user, account, onAccountChange, onUserPatch, onDeleted, data, online, onClearLocal, onExportBackup, onImportBackup, onResetLearning, onLogout, onLogin, onOpenEmailRegister }: Props) {
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [flash, setFlash] = useState<Flash | null>(null);
  const backupInput = useRef<HTMLInputElement | null>(null);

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
      .catch((e: Error) => setFlash({ kind: "err", text: e.message, area: "devices" }))
      .finally(() => setLoading(false));
  }, [user]);

  async function revoke(id: string) {
    if (!window.confirm("この端末を解除します。次の操作からログインが必要になります。")) return;
    try {
      await api.revokeDevice(id);
      setDevices((ds) => ds.filter((d) => d.id !== id));
      setFlash({ kind: "ok", text: "端末を解除しました。", area: "devices" });
    } catch (e) {
      setFlash({ kind: "err", text: (e as Error).message, area: "devices" });
    }
  }

  async function loadClaims() {
    setFlash(null);
    try {
      const r = await api.claims();
      setClaims(r.claims);
    } catch (e) {
      setFlash({ kind: "err", text: (e as Error).message, area: "claims" });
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
      setFlash({ kind: "ok", text: merge ? "記録をまとめました。" : "仮アカウントを破棄しました。", area: "claims" });
    } catch (e) {
      setFlash({ kind: "err", text: (e as Error).message, area: "claims" });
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
    setFlash(null);
    setAccBusy(true);
    try {
      const r = await api.updateMe(body);
      onUserPatch({ nickname: r.nickname, rankOptIn: r.rankOptIn });
      onAccountChange(r.account);
      setFlash({ kind: "ok", text: ok, area: "privacy" });
    } catch (e) {
      setFlash({ kind: "err", text: (e as Error).message, area: "privacy" });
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
      setFlash({ kind: "err", text: (e as Error).message, area: "delete" });
      setAccBusy(false);
    }
  }

  return (
    <div className="page page-narrow devices-page">
      <header className="dev-head">
        <h1>この端末の記録</h1>
        <p className="lede">
          未送信の解答はこの端末に残ります。別の利用者に切り替えるときは、端末のデータを消してください。
        </p>
      </header>

      <section className="dev-hero" aria-labelledby="dev-state-title">
        <div className="dev-hero-head">
          <h2 id="dev-state-title" className="dev-hero-label">いまの状態</h2>
          <span className={`badge dev-status ${online ? "sync" : "local"}`}>
            {online ? <Wifi size={14} aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}
            {online ? "オンライン" : "オフライン"}
          </span>
        </div>

        <div className="dev-identity">
          <span className="dev-avatar" aria-hidden="true">
            {user ? <User size={22} /> : <MonitorSmartphone size={22} />}
          </span>
          <div className="dev-identity-text">
            <div className="dev-name">{user ? displayName(user) : "ゲスト"}</div>
            <div className="dev-sub">{user ? formatClass(user.grade, user.klass) : "記録はこの端末のみに保存されます"}</div>
          </div>
        </div>

        <div className="dev-stats">
          <div className="dev-stat">
            <span className="dev-stat-label">未送信の解答</span>
            <span className="dev-stat-value num">
              {data.queue.length}
              <small>件</small>
            </span>
          </div>
          <div className="dev-stat">
            <span className="dev-stat-label">中断中のセット</span>
            <span className="dev-stat-value">{data.activeSession ? `${data.activeSession.size}問` : "なし"}</span>
          </div>
        </div>

        {user ? (
          <div className="dev-hero-actions">
            <button className="btn ghost" onClick={onLogout}>
              <LogOut size={17} aria-hidden="true" />
              ログアウト
            </button>
            <button className="btn ghost dev-clear-btn" onClick={onClearLocal}>
              <Trash2 size={17} aria-hidden="true" />
              端末のデータを消す
            </button>
          </div>
        ) : (
          <div className="dev-hero-actions">
            <button className="btn dev-wide-btn" onClick={onLogin}>
              <LogIn size={18} aria-hidden="true" />
              ログインして記録を残す
            </button>
          </div>
        )}

        <p className="dev-note">
          <MonitorSmartphone size={15} aria-hidden="true" />
          <span>未送信の解答・設定・学習履歴をこの端末に保存します。ログイン中は学習記録の一部がサーバーと同期されます。</span>
        </p>
      </section>

      <section className="dev-section" aria-labelledby="dev-data-title">
        <div className="dev-section-head">
          <h2 id="dev-data-title">学習データ</h2>
          <span className="dev-section-meta">バックアップとリセット</span>
        </div>
        <div className="dev-card">
          <p className="dev-card-copy">学習設定、進捗、要復習の星を JSON ファイルに保存・復元できます。</p>
          <button className="dev-action-row" type="button" onClick={onExportBackup}>
            <Download size={19} aria-hidden="true" />
            <span className="dev-action-text">バックアップを保存</span>
          </button>
          <button className="dev-action-row" type="button" onClick={() => backupInput.current?.click()}>
            <Upload size={19} aria-hidden="true" />
            <span className="dev-action-text">バックアップを読み込む</span>
          </button>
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
          <button className="dev-action-row danger" type="button" onClick={onResetLearning}>
            <RotateCcw size={19} aria-hidden="true" />
            <span className="dev-action-text">
              学習履歴をリセット
              <small>進捗と要復習の星を消します</small>
            </span>
          </button>
        </div>
      </section>

      {user && (
        <section className="dev-section" aria-labelledby="dev-devices-title">
          <div className="dev-section-head">
            <h2 id="dev-devices-title">ログイン中の端末</h2>
            <span className="dev-section-meta">最大5台</span>
          </div>
          <div className="dev-card">
            <FlashNote flash={flash} area="devices" />
            {loading && <p className="dev-empty">読み込み中…</p>}
            {!loading && devices.length === 0 && <p className="dev-empty">端末の一覧を取得できませんでした。</p>}
            {devices.map((d) => (
              <div key={d.id} className="dev-device-row">
                <span className="dev-row-icon" aria-hidden="true">
                  <MonitorSmartphone size={19} />
                </span>
                <div className="dev-device-text">
                  <div className="dev-device-name">
                    {d.deviceName}
                    {d.current && <span className="badge sync">この端末</span>}
                  </div>
                  <div className="dev-device-meta">最終利用 {new Date(d.lastSeenAt).toLocaleString("ja-JP")}</div>
                </div>
                {!d.current && (
                  <button className="dev-revoke" type="button" onClick={() => void revoke(d.id)} aria-label={`${d.deviceName} を解除`}>
                    解除
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {user && (
        <section className="dev-section" id="account-panel" aria-labelledby="dev-privacy-title">
          <div className="dev-section-head">
            <h2 id="dev-privacy-title">ランキングとプライバシー</h2>
          </div>
          <div className="dev-card dev-privacy-card">
            <FlashNote flash={flash} area="privacy" />

            <div className="dev-field">
              <label className="dev-field-label" htmlFor="nickname">
                ランキング用ニックネーム
                <span className="dev-field-max">12文字まで</span>
              </label>
              <div className="dev-input-row">
                <input
                  className="input"
                  id="nickname"
                  value={nick}
                  maxLength={12}
                  onChange={(e) => setNick(e.target.value)}
                  placeholder="例: ほし"
                />
                <button
                  className="btn dev-save-btn"
                  disabled={accBusy || nick.trim() === (user.nickname ?? "")}
                  onClick={() => void patchMe({ nickname: nick.trim() === "" ? null : nick.trim() }, "ニックネームを保存しました")}
                >
                  保存
                </button>
              </div>
              <p className="dev-help">本名・学籍番号と分かるもの、不適切な語は使えません。教員が変更・非表示にすることがあります。</p>
            </div>

            <button
              type="button"
              className="toggle-row"
              role="switch"
              aria-checked={user.rankOptIn}
              id="rank-optin"
              disabled={accBusy || user.status !== "active"}
              onClick={() =>
                void patchMe(
                  { rankOptIn: !user.rankOptIn },
                  !user.rankOptIn ? "個人ランキングに参加します" : "個人ランキングへの参加をやめました",
                )
              }
            >
              <span className="toggle-text">
                <span className="toggle-title">個人ランキングに参加する</span>
                <span className="toggle-note">
                  {user.status !== "active"
                    ? "仮アカウントは参加できません。学校のChromebookで「自分です」を選ぶと使えます。"
                    : "初期設定はオフです。ニックネームで上位10名と自分の順位が表示されます。クラス対抗には、参加しなくても数えられます。"}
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
                  onClick={() =>
                    void patchMe(
                      { researchConsent: !account.researchConsent },
                      !account.researchConsent ? "研究への協力に同意しました" : "同意を撤回しました",
                    )
                  }
                >
                  <span className="toggle-text">
                    <span className="toggle-title">教育研究への協力に同意する<span className="dev-optional">任意</span></span>
                    <span className="toggle-note">
                      学習記録を、個人が分からない形にして教育研究に使います。いつでも撤回できます。すでに書き出し・公表したものは取り消せません。未成年の場合は保護者の同意が必要です。
                    </span>
                    {account.consentAt && (
                      <span className="toggle-note dev-consent-state">
                        {account.researchConsent ? "同意" : "不同意"}：{account.consentAt.slice(0, 10)}
                      </span>
                    )}
                  </span>
                  <span className="switch" aria-hidden="true"><span className="knob" /></span>
                </button>

                <div className="dev-terms">
                  <button
                    type="button"
                    className="dev-link-btn"
                    aria-expanded={showTerms}
                    onClick={() => setShowTerms((v) => !v)}
                  >
                    <FileText size={18} aria-hidden="true" />
                    <span>{showTerms ? "利用規約を閉じる" : "利用規約・データの扱いを確認する"}</span>
                    <ChevronRight size={18} className={`dev-chevron ${showTerms ? "open" : ""}`} aria-hidden="true" />
                  </button>
                  <p className="dev-terms-meta">
                    同意した版：{account.termsVersion ?? "—"}
                    {account.termsAt ? `（${account.termsAt.slice(0, 10)}）` : ""}
                  </p>
                  {showTerms && <div className="terms-body">{TERMS_BODY}</div>}
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {isSchoolUser && (
        <section className="dev-section" aria-labelledby="dev-email-title">
          <div className="dev-section-head">
            <h2 id="dev-email-title">個人の端末でも使う</h2>
            <span className="dev-section-meta">個人メール</span>
          </div>
          <div className="dev-card">
            <p className="dev-card-copy">
              自宅の端末では、登録した個人メールに届く6桁のコードでログインします。登録は専用の画面で行います。
            </p>
            <button className="dev-action-row accent" type="button" onClick={onOpenEmailRegister}>
              <Mail size={19} aria-hidden="true" />
              <span className="dev-action-text">個人メールの登録画面へ</span>
              <ChevronRight size={18} className="dev-chevron" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      {isSchoolUser && (
        <section className="dev-section" aria-labelledby="dev-claims-title">
          <div className="dev-section-head">
            <h2 id="dev-claims-title">仮アカウントの確認</h2>
            <span className="dev-section-meta">個人の端末を先に使った場合</span>
          </div>
          <div className="dev-card">
            <FlashNote flash={flash} area="claims" />
            <p className="dev-card-copy">
              個人の端末で先に使い、学年・組・番号・姓が名簿と一致した仮アカウントがあると、ここに表示されます。本人なら「自分です」を選んで記録をまとめます。
            </p>
            {claims === null && (
              <button className="dev-action-row" type="button" onClick={() => void loadClaims()}>
                <Search size={19} aria-hidden="true" />
                <span className="dev-action-text">仮アカウントを探す</span>
                <ChevronRight size={18} className="dev-chevron" aria-hidden="true" />
              </button>
            )}
            {claims !== null && claims.length === 0 && (
              <p className="dev-empty">本人宛ての仮アカウントはありません。</p>
            )}
            {claims?.map((c) => (
              <div key={c.id} className="dev-claim-row">
                <div className="dev-claim-text">
                  <div className="dev-device-name">{c.name}（{formatClass(c.grade, c.klass)}）</div>
                  <div className="dev-device-meta">{c.emailMasked}</div>
                </div>
                <div className="dev-claim-actions">
                  <button className="btn dev-claim-btn" type="button" onClick={() => void resolve(c.id, true)}>自分です</button>
                  <button className="btn ghost dev-claim-btn" type="button" onClick={() => void resolve(c.id, false)}>違います</button>
                </div>
              </div>
            ))}
            {claims !== null && (
              <button className="dev-link-btn dev-claim-retry" type="button" onClick={() => void loadClaims()}>
                <Search size={17} aria-hidden="true" />
                <span>もう一度探す</span>
              </button>
            )}
          </div>
        </section>
      )}

      {user?.role === "student" && (
        <section className="dev-section dev-danger-zone" aria-labelledby="dev-delete-title">
          <div className="dev-section-head">
            <h2 id="dev-delete-title">アカウントの削除</h2>
            <span className="dev-section-meta">同意の撤回</span>
          </div>
          <div className="dev-card dev-danger-card">
            <FlashNote flash={flash} area="delete" />
            <p className="dev-card-copy">
              アカウントと学習記録、登録した個人メールをすぐに削除します。元に戻せません。続けるには「削除」と入力してください。
            </p>
            <div className="dev-delete-row">
              <input
                className="input"
                id="delete-confirm"
                value={delText}
                onChange={(e) => setDelText(e.target.value)}
                placeholder="削除"
                aria-label="確認のため「削除」と入力"
              />
              <button
                className="btn dev-delete-btn"
                id="delete-account"
                disabled={accBusy || delText !== "削除"}
                onClick={() => void deleteAccount()}
              >
                削除する
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
