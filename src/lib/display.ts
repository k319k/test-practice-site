/** 画面に出す名前。名簿の本名（name）は使わず、ニックネームだけを使う。 */
export function displayName(user: { nickname?: string | null } | null | undefined): string {
  const n = (user?.nickname ?? "").trim();
  return n || "名無し";
}

/**
 * 学年・組の表示。組は 1, 2, 3, 4 の番号で表す（「3-1」は組番号ではない）。
 * 古いデータに "3-1" のような学年付きの値が残っていても、組番号だけを取り出して
 * 「3年1組」の形にする。
 */
export function formatClass(grade: string | null | undefined, klass: string | null | undefined): string {
  const g = (grade ?? "").normalize("NFKC").trim().replace(/年$/, "");
  const k = (klass ?? "").normalize("NFKC").trim().replace(/組$/, "");
  if (!k) return g ? `${g}年` : "";
  const combined = k.match(/^(\d+)\s*(?:年|[-‐‑–—−－ー/／.．の])\s*(\d+)$/);
  const num = combined ? String(Number(combined[2])) : /^\d+$/.test(k) ? String(Number(k)) : null;
  if (num) return g ? `${Number(g)}年${num}組` : `${num}組`;
  return g ? `${g}年${k}` : k;
}
