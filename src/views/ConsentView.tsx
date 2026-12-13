import { useState } from "react";
import { AccountInfo } from "../lib/types";
import { api } from "../lib/api";

/** 利用規約とデータの扱い（設計書 第11章の要点）。版は worker/account.ts の TERMS_VERSION と一致させる */
export const TERMS_BODY = (
  <div className="small">
    <p><b>集めるもの</b>　氏名・クラス・番号は名簿のものだけです。学習の記録（解いた問題・正誤・解答時間）を、あなたの記録として保存します。</p>
    <p><b>使いみち</b>　学習の記録と、先生によるクラス全体の集計（個人は含みません）に使います。ランキングは学習量を競う表示で、成績や評価には使いません。</p>
    <p><b>見られる人</b>　教員は個人の記録も見られますが、見た事実は記録に残ります。ほかの生徒には、ニックネームで参加した順位だけが見えます。</p>
    <p><b>ゲスト</b>　ログインしない体験の解答は、サーバに送りません。</p>
    <p><b>削除</b>　設定の「アカウントの削除」から、いつでもすぐに削除できます。</p>
    <p><b>教育研究への協力（任意）</b>　同意した人の記録だけを、名前やクラスが分からない番号に置き換えて分析します。同意しなくても、すべての機能を使えます。いつでも撤回でき、撤回すると以後の分析から外れます（すでに書き出した・公表したものは取り消せません）。未成年の場合は保護者の同意が必要です。</p>
  </div>
);

interface Props {
  account: AccountInfo;
  userName: string;
  onAccepted: (a: AccountInfo) => void;
  onLogout: () => void;
}

/**
 * 初回ログイン時の同意画面。利用規約への同意が済むまで学習画面へ進めない。
 * 研究への協力は任意（設計書 11.5「同意を得た生徒のみ」）。チェックを入れなくても始められる。
 */
export function ConsentView({ account, userName, onAccepted, onLogout }: Props) {
  const [terms, setTerms] = useState(false);
  const [research, setResearch] = useState(account.researchConsent);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function accept() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.updateMe({ termsVersion: account.termsCurrent, researchConsent: research });
      onAccepted(r.account);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="page page-narrow" id="consent">
      <div className="kicker">はじめに</div>
      <h1>利用規約とデータの扱い</h1>
      <p className="lede">{userName ? `${userName} さん、` : ""}はじめる前に、次の内容を確認してください。</p>
      <div className="panel terms-body" style={{ marginTop: 18 }}>{TERMS_BODY}</div>
      {err && <div className="notice" style={{ marginTop: 14 }}>{err}</div>}
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start", marginTop: 18 }}>
        <input type="checkbox" id="consent-terms" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
        <span><b>利用規約とデータの扱いを読み、同意します</b>（必須）</span>
      </label>
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start", marginTop: 12 }}>
        <input type="checkbox" id="consent-research" checked={research} onChange={(e) => setResearch(e.target.checked)} />
        <span>
          学習の記録を、個人が分からない形にして教育研究に使うことに同意します（<b>任意</b>・あとから変えられます）
        </span>
      </label>
      <div style={{ display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap" }}>
        <button className="btn big" id="consent-accept" disabled={!terms || busy} onClick={() => void accept()}>
          {busy ? "記録中…" : "同意して始める"}
        </button>
        <button className="btn ghost" onClick={onLogout} disabled={busy}>同意せずログアウト</button>
      </div>
    </div>
  );
}
