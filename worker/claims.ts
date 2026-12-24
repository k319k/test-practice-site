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
  const x = (a ?? "").trim();
  const y = (b ?? "").trim();
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // 短い方が1文字（「佐」）だけなら、同姓の別人と区別できないので一致としない
  if (short.length < 2) return false;
  return long.startsWith(short);
}

export function sameClass(a: ClaimPerson, b: ClaimPerson): boolean {
  return (a.grade ?? "") === (b.grade ?? "") && (a.klass ?? "") === (b.klass ?? "");
}

/** 一覧に出す・統合してよい相手か */
export function canTouchClaim(me: ClaimPerson, claim: ClaimPerson): boolean {
  return sameClass(me, claim) && sameFamilyName(me.name, claim.name);
}

/** 個人端末での仮登録は名簿の番号・クラス・姓がすべて一致する場合だけ許可する */
export function matchesRosterIdentity(
  input: { grade: string; klass: string; schoolNo: string; familyName: string },
  roster: ClaimRosterPerson,
): boolean {
  const grade = input.grade.trim();
  const klass = input.klass.trim();
  const rosterKlass = (roster.klass ?? "").trim();
  return (
    input.schoolNo.trim() === (roster.schoolNo ?? "").trim() &&
    grade === (roster.grade ?? "").trim() &&
    (klass === rosterKlass || `${grade}-${klass}` === rosterKlass) &&
    sameFamilyName(roster.name, input.familyName)
  );
}

/** 仮アカウントは集計（ランキング・クラス）に入れない（10.3） */
export function inRanking(u: { status: string; role: string; rankOptIn: boolean }): boolean {
  return u.status === "active" && u.role === "student" && u.rankOptIn;
}
