/**
 * アカウント・お知らせ・研究用書き出しの純粋関数（設計書 4.5 / 11.5 / 11.7）。
 * DB にも Request にも触れないので、単体テストで境界を固定できる。
 */

export const TERMS_VERSION = "2026-12";
export const NICKNAME_MAX = 12;

const NG_WORDS = ["死ね", "しね", "殺す", "ころす", "バカ", "ばか", "アホ", "あほ", "うんこ", "ちんこ", "まんこ", "セックス", "fuck", "shit"];

export type NickCheck = { ok: true; value: string } | { ok: false; message: string };

/**
 * 4.5「本名・学籍番号と分かるもの、不適切な語は使えない」。
 * 本名（姓・名のどちらか2文字以上）、学籍番号、数字だけの並びを拒否する。
 */
export function checkNickname(raw: unknown, who: { name?: string | null; schoolNo?: string | null }): NickCheck {
  if (typeof raw !== "string") return { ok: false, message: "ニックネームを入力してください" };
  const nick = raw.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (nick.length < 1) return { ok: false, message: "ニックネームを入力してください" };
  if ([...nick].length > NICKNAME_MAX) return { ok: false, message: `ニックネームは${NICKNAME_MAX}文字までです` };
  if (/[<>"'`\u0000-\u001f]/.test(nick)) return { ok: false, message: "使えない文字が含まれています" };
  if (/^[0-9\s-]+$/.test(nick) && nick.replace(/\D/g, "").length >= 3) return { ok: false, message: "数字だけのニックネームは使えません（番号と分かるため）" };
  const lower = nick.toLowerCase();
  if (NG_WORDS.some((w) => lower.includes(w.toLowerCase()))) return { ok: false, message: "使えない言葉が含まれています" };
  if (who.schoolNo && lower.includes(String(who.schoolNo).toLowerCase())) return { ok: false, message: "学籍番号と分かるものは使えません" };
  const name = (who.name ?? "").normalize("NFKC").replace(/\s+/g, "");
  if (name.length >= 2) {
    // 名簿はフルネーム。先頭2文字（姓の目安）・末尾2文字（名の目安）・全体のどれかを含めば本名とみなす
    const parts = new Set([name, name.slice(0, 2), name.slice(-2)]);
    for (const p of parts) if (p.length >= 2 && lower.includes(p.toLowerCase())) return { ok: false, message: "本名と分かるものは使えません" };
  }
  return { ok: true, value: nick };
}

export type NoticeInput = { ok: true; title: string | null; body: string; importance: "normal" | "important" } | { ok: false; message: string };

export function checkNotice(raw: unknown): NoticeInput {
  if (!raw || typeof raw !== "object") return { ok: false, message: "本文が不正です" };
  const r = raw as Record<string, unknown>;
  const body = typeof r.body === "string" ? r.body.trim() : "";
  if (body.length < 1) return { ok: false, message: "お知らせの本文を入力してください" };
  if (body.length > 500) return { ok: false, message: "本文は500文字までです" };
  let title: string | null = null;
  if (r.title !== undefined && r.title !== null && r.title !== "") {
    if (typeof r.title !== "string") return { ok: false, message: "題名が不正です" };
    title = r.title.trim().slice(0, 40) || null;
  }
  const importance = r.importance === "important" ? "important" : r.importance === undefined || r.importance === "normal" ? "normal" : null;
  if (!importance) return { ok: false, message: "重要度が不正です" };
  return { ok: true, title, body, importance };
}

/** 仮名ID（11.5）。利用者IDと秘密鍵から計算し、鍵が無ければ作らない。同意撤回時も同じ計算で求められる。 */
export async function pseudonymId(key: string, userId: string): Promise<string> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode(userId));
  return [...new Uint8Array(sig)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** CSV の1セル。式として解釈されないよう先頭の = + - @ を無害化する（CSVインジェクション対策）。 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: Array<Array<unknown>>): string {
  return [header.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n") + "\r\n";
}
