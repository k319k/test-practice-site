import { useState } from "react";
import { AccountInfo } from "../lib/types";
import { api } from "../lib/api";

/** 研究協力の説明（同意画面と設定画面で共用） */
export const RESEARCH_BODY = (
  <p>
    <b>教育研究への協力（任意）</b>　同意した場合、学習記録を仮名IDに置き換えて教育研究に利用します。
    同意した場合に限り、学習記録を仮名IDに置き換えた研究用データの書き出し対象にします。
    氏名・クラス・番号・メールアドレスは研究用書き出しに含みません。同意しなくてもすべての機能を使えます。
    その場合もサービス運用や先生の画面に必要な学習記録は保存されますが、研究用の書き出しには含まれません。
    いつでも撤回でき、撤回後は研究用の書き出し対象から外れます（すでに書き出した・公表したものは取り消せません）。
    未成年の場合は保護者の同意が必要です。
  </p>
);

/** 利用規約とデータの扱い（設計書 第11章の要点）。版は worker/account.ts の TERMS_VERSION と一致させる */
export const TERMS_BODY = (
  <div className="small">
    <p><b>集めるもの</b>　氏名・クラス・番号は名簿のものだけです。学習の記録（解いた問題・正誤・解答時間）を、あなたの記録として保存します。</p>
    <p><b>使いみち</b>　学習の記録と、先生によるクラス全体の集計（個人は含みません）に使います。ランキングは学習量を競う表示で、成績や評価には使いません。</p>
    <p><b>見られる人</b>　教員は個人の記録も見られますが、見た事実は記録に残ります。ほかの生徒には、ニックネームで参加した順位だけが見えます。</p>
    <p><b>ゲスト</b>　ログインしない体験の解答は、サーバに送りません。</p>
    <p><b>削除</b>　設定の「アカウントの削除」から、いつでもすぐに削除できます。</p>
    {RESEARCH_BODY}
  </div>
);

interface Props {
  account: AccountInfo;
  userName: string;
  requireTerms: boolean;
  askResearch: boolean;
  onAccepted: (a: AccountInfo) => void;
  onLogout: () => void;
}

/**
 * 初回ログイン時の同意画面。利用規約への同意が済むまで学習画面へ進めない。
 * 研究への協力は任意（設計書 11.5「同意を得た生徒のみ」）。チェックを入れなくても始められる。
 */
export function ConsentView({ account, userName, requireTerms, askResearch, onAccepted, onLogout }: Props) {
  const [terms, setTerms] = useState(!requireTerms);
  const [research, setResearch] = useState<boolean | null>(
    () => askResearch && account.consentAt ? account.researchConsent : null,
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function accept() {
    setBusy(true);
    setErr(null);
    try {
      const body: Parameters<typeof api.updateMe>[0] = {};
      if (requireTerms) body.termsVersion = account.termsCurrent;
      if (askResearch && research !== null) body.researchConsent = research;
      const r = await api.updateMe(body);
      onAccepted(r.account);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="page page-narrow" id="consent">
      <div className="kicker">はじめに</div>
      <h1>{requireTerms ? "利用規約とデータの扱い" : "教育研究への協力について"}</h1>
      <p className="lede">{userName ? `${userName} さん、` : ""}{requireTerms ? "はじめる前に、次の内容を確認してください。" : "研究への協力について選択してください。"}</p>
      <div className="panel terms-body" style={{ marginTop: 18 }}>{requireTerms ? TERMS_BODY : RESEARCH_BODY}</div>
      {err && <div className="notice" style={{ marginTop: 14 }}>{err}</div>}
      {requireTerms && (
        <button
          type="button"
          className="check-row"
          role="checkbox"
          aria-checked={terms}
          id="consent-terms"
          onClick={() => setTerms((v) => !v)}
        >
          <span className="check-box" aria-hidden="true">
            <svg viewBox="0 0 20 20" width="16" height="16"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
          <span><b>利用規約とデータの扱いを読み、同意します</b>（必須）</span>
        </button>
      )}
      {askResearch && (
        <fieldset className="choice-fieldset">
          <legend className="small">研究への協力（どちらかを選択）</legend>
          <div className="choice-cards" role="radiogroup" aria-label="研究への協力">
            <button
              type="button"
              className="radio-card"
              role="radio"
              aria-checked={research === true}
              data-value="yes"
              onClick={() => setResearch(true)}
            >
              <span className="radio-dot" aria-hidden="true" />
              <span>教育研究への協力に同意する</span>
            </button>
            <button
              type="button"
              className="radio-card"
              role="radio"
              aria-checked={research === false}
              data-value="no"
              onClick={() => setResearch(false)}
            >
              <span className="radio-dot" aria-hidden="true" />
              <span>同意しない</span>
            </button>
          </div>
        </fieldset>
      )}
      <div style={{ display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap" }}>
        <button className="btn big" id="consent-accept" disabled={(requireTerms && !terms) || (askResearch && research === null) || busy} onClick={() => void accept()}>
          {busy ? "記録中…" : requireTerms ? "同意して始める" : "回答して始める"}
        </button>
        <button className="btn ghost" onClick={onLogout} disabled={busy}>{requireTerms ? "同意せずログアウト" : "ログアウト"}</button>
      </div>
    </div>
  );
}
