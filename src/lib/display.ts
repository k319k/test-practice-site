/** 画面に出す名前。名簿の本名（name）は使わず、ニックネームだけを使う。 */
export function displayName(user: { nickname?: string | null } | null | undefined): string {
  const n = (user?.nickname ?? "").trim();
  return n || "名無し";
}

/**
 * 学年・組の表示。名簿や端末によって klass が "1" のことも "3-1" のこともあるので、
 * どちらでも「3-1」の形にそろえる（"3-3-1" にしない）。
 */
export function formatClass(grade: string | null | undefined, klass: string | null | undefined): string {
  const g = (grade ?? "").normalize("NFKC").trim().replace(/年$/, "");
  const k = (klass ?? "").normalize("NFKC").trim();
  if (!k) return g ? `${g}年` : "";
  const combined = k.match(/^(\d+)\s*(?:年|[-‐‑–—−－ー/／.．の])\s*(\d+)$/);
  if (combined) return `${Number(combined[1])}-${Number(combined[2])}`;
  if (/^\d+$/.test(k)) return g ? `${Number(g)}-${Number(k)}` : `${Number(k)}組`;
  return g ? `${g}年${k}` : k;
}
