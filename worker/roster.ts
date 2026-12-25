/**
 * 学校アカウントと名簿の紐づけ（設計書 10.1 / T-S2 / V15）。
 *
 * 初回は名簿のメール（SHA-256）で照合し、以後は不変の sub（users.google_sub）で
 * 紐づける。名簿に既に別の sub が付いている場合は、上書きせずに断る。
 */

export type RosterDecision =
  | { action: "link" } // まだ sub が無い名簿行に、この sub を付ける
  | { action: "already"; sub: string } // この sub が既に付いている
  | { action: "conflict"; sub: string }; // 別の sub が付いている（上書きしない）

export function decideRosterLink(existingSub: string | null | undefined, claimSub: string): RosterDecision {
  const current = (existingSub ?? "").trim();
  if (!current) return { action: "link" };
  if (current === claimSub) return { action: "already", sub: current };
  return { action: "conflict", sub: current };
}
