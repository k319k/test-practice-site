/**
 * 仮アカウントの可視範囲（設計書 10.3 / A6 / T-S16）。
 *
 * 学校アカウントでログインした人が見てよいのは、同学年・同クラスで姓が一致する
 * 仮アカウントだけ。IDを当ててもこの条件を外れた相手は統合・破棄できない。
 * 一覧（GET /api/auth/claims）と確定（POST /api/auth/claims/:id/resolve）で
 * 同じ規則を使うため、判定をここに1つだけ置く。
 */

export interface ClaimPerson {
  grade: string | null;
  klass: string | null;
  name: string | null;
}

export interface ClaimRosterPerson extends ClaimPerson {
  schoolNo: string | null;
}

/**
 * 名簿はフルネーム、仮登録は姓だけのことがある。
 * どちらかがどちらかの先頭と一致すれば同じ姓とみなす。
 * 「佐」と「佐々木」のような1文字だけの一致は、先頭一致でも別人なので
 * 呼び出し側で姓の長さを見る必要がある（下の sameName で扱う）。
 */
export function sameFamilyName(a: string | null, b: string | null): boolean {
  // 名簿は「佐藤 太郎」のように空白を含むことがある。全角・空白の違いは無視する。
  const x = (a ?? "").normalize("NFKC").replace(/\s+/g, "");
  const y = (b ?? "").normalize("NFKC").replace(/\s+/g, "");
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // 短い方が1文字（「佐」）だけなら、同姓の別人と区別できないので一致としない
  if (short.length < 2) return false;
  return long.startsWith(short);
}

/** 学年の表記ゆれ（"3年"・全角数字・空白）を数字だけにそろえる */
export function normalizeGrade(raw: string | null | undefined): string {
  const s = (raw ?? "").normalize("NFKC").replace(/\s+/g, "").replace(/年$/, "");
  return /^\d+$/.test(s) ? String(Number(s)) : s;
}

/**
 * 組の表記を「学年を除いた組番号」にそろえる。
 * 名簿や画面では "3-1" のような学年付きの値、入力では "1" のような組だけの値がある。
 * 学年付きの値が別学年を指しているときは null（不一致）を返す。
 */
export function classNumber(klass: string | null | undefined, grade?: string | null): string | null {
  const k = (klass ?? "").normalize("NFKC").replace(/\s+/g, "").replace(/組$/, "");
  if (!k) return null;
  const combined = k.match(/^(\d+)(?:年|[-‐‑–—−－ー/／.．の])(\d+)$/);
  if (combined) {
    const g = normalizeGrade(grade);
    if (g && String(Number(combined[1])) !== g) return null;
    return String(Number(combined[2]));
  }
  if (/^\d+$/.test(k)) return String(Number(k));
  return k;
}

export function sameClass(a: ClaimPerson, b: ClaimPerson): boolean {
  const ga = normalizeGrade(a.grade);
  const gb = normalizeGrade(b.grade);
  if (ga !== gb) return false;
  const ca = classNumber(a.klass, ga);
  const cb = classNumber(b.klass, gb);
  if (ca !== null && cb !== null) return ca === cb;
  return (a.klass ?? "").normalize("NFKC").trim() === (b.klass ?? "").normalize("NFKC").trim();
}

/**
 * 番号の照合。名簿は "109" のような学年通し番号、画面の入力は "9" のような
 * 組内番号（またはその逆）。先頭ゼロの違いも含めて同じ番号なら一致とみなす。
 * 学科など数字でない番号（"D1" 等）は完全一致だけ。
 */
export function sameSchoolNo(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? "").normalize("NFKC").replace(/\s+/g, "").toUpperCase();
  const y = (b ?? "").normalize("NFKC").replace(/\s+/g, "").toUpperCase();
  if (!x || !y) return false;
  if (x === y) return true;
  if (!/^\d+$/.test(x) || !/^\d+$/.test(y)) return false;
  const nx = Number(x);
  const ny = Number(y);
  if (nx === ny) return true;
  const [short, long] = nx < ny ? [nx, ny] : [ny, nx];
  // 学年通し番号（3桁）の下2桁と、組内番号（2桁以下）を同一視する。
  // 学籍番号（5桁、例: 24041）は下2桁が同じ別の生徒がいるため、下2桁では照合しない
  return short < 100 && long >= 100 && long < 1000 && long % 100 === short;
}

/** 一覧に出す・統合してよい相手か */
export function canTouchClaim(me: ClaimPerson, claim: ClaimPerson): boolean {
  return sameClass(me, claim) && sameFamilyName(me.name, claim.name);
}

/**
 * 出席番号。名簿には出席番号の列が無いが、学籍番号（5桁）は出席番号順に
 * 並んでいる（実データで 3年1組 24109 長谷川 = 28番 と一致）。
 * 学年・組ごとに学籍番号の昇順で並べ、1から振った位置を出席番号とする。
 * 数字でない番号（デモ用の "D1" など）は後ろに回す。
 */
export function attendanceNumbers<T extends { id: string; school_no: string | null; grade: string | null; klass: string | null }>(
  rows: T[],
): Map<string, string> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const grade = normalizeGrade(row.grade);
    const klass = classNumber(row.klass, grade) ?? (row.klass ?? "").normalize("NFKC").trim();
    if (!grade || !klass) continue;
    const key = `${grade}|${klass}`;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const out = new Map<string, string>();
  for (const list of groups.values()) {
    list.sort((a, b) => {
      const x = (a.school_no ?? "").normalize("NFKC").trim();
      const y = (b.school_no ?? "").normalize("NFKC").trim();
      const xn = /^\d+$/.test(x);
      const yn = /^\d+$/.test(y);
      if (xn && yn) return Number(x) - Number(y);
      if (xn !== yn) return xn ? -1 : 1;
      return x.localeCompare(y);
    });
    list.forEach((row, index) => out.set(row.id, String(index + 1)));
  }
  return out;
}

/** 個人端末での仮登録は名簿の番号・クラス・姓がすべて一致する場合だけ許可する */
export function matchesRosterIdentity(
  input: { grade: string; klass: string; schoolNo: string; familyName: string },
  roster: ClaimRosterPerson,
  attendanceNo?: string | null,
): boolean {
  const grade = normalizeGrade(input.grade);
  if (!grade || grade !== normalizeGrade(roster.grade)) return false;
  const inputClass = classNumber(input.klass, grade);
  const rosterClass = classNumber(roster.klass, grade);
  if (inputClass === null || rosterClass === null || inputClass !== rosterClass) return false;
  const inputNo = input.schoolNo.normalize("NFKC").replace(/\s+/g, "").toUpperCase();
  const att = (attendanceNo ?? "").normalize("NFKC").replace(/\s+/g, "").toUpperCase();
  const numberMatches = sameSchoolNo(input.schoolNo, roster.schoolNo) || (!!att && inputNo === att);
  return numberMatches && sameFamilyName(roster.name, input.familyName);
}

/** 仮アカウントは集計（ランキング・クラス）に入れない（10.3） */
export function inRanking(u: { status: string; role: string; rankOptIn: boolean }): boolean {
  return u.status === "active" && u.role === "student" && u.rankOptIn;
}
