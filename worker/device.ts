/**
 * User-Agent から端末名を作る。設計書 10.4 の端末一覧で読める長さにする。
 * 例: "Chrome / macOS"、"Chromebook"、"Safari / iPhone"
 */

/** Chromebook か（学校の端末） */
export function isChromebook(ua: string): boolean {
  return /CrOS/i.test(ua);
}

/** OS の表示名 */
export function osName(ua: string): string {
  if (/CrOS/i.test(ua)) return "Chromebook";
  if (/iPhone|iPod/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac OS X|Macintosh/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "";
}

/** ブラウザの表示名 */
export function browserName(ua: string): string {
  // Edge は Chrome の UA も含むので先に見る
  if (/Edg\//i.test(ua)) return "Edge";
  if (/OPR\/|Opera/i.test(ua)) return "Opera";
  if (/Firefox\//i.test(ua)) return "Firefox";
  if (/Chrome\//i.test(ua)) return "Chrome";
  if (/Safari\//i.test(ua)) return "Safari";
  return "";
}

/**
 * 一覧に出す端末名。読めない UA は「端末」。
 * 40文字を超えないように切る（DB に入る長さ）。
 */
export function deviceNameFromUA(ua: string | null | undefined): string {
  const s = (ua ?? "").trim();
  if (!s) return "端末";
  // 既に短い表示名（「Chrome / macOS」など）が入っている場合はそのまま
  if (/^[^()]{1,20} \/ [^()]{1,20}$/.test(s)) return s;
  const os = osName(s);
  const browser = browserName(s);
  if (browser && os) return `${browser} / ${os}`;
  if (os) return os;
  if (browser) return browser;
  // 覚えのない UA はそのまま（長すぎる分だけ切る）
  return s.slice(0, 40);
}
