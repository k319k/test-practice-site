import { describe, expect, it } from "vitest";
import { decideRosterLink } from "../worker/roster";

/**
 * 設計書 10.1 / T-S2: 初回は名簿のメールで照合し、以後は不変の sub で紐づける。
 * 既に別の sub が付いている名簿行は上書きしない（なりすまし防止）。
 */

describe("名簿と学校アカウントの紐づけ（10.1）", () => {
  it("sub がまだ無い名簿行は紐づける", () => {
    expect(decideRosterLink(null, "sub-a")).toEqual({ action: "link" });
  });

  it("空文字も未設定として扱う", () => {
    expect(decideRosterLink("", "sub-a")).toEqual({ action: "link" });
  });

  it("同じ sub なら何もしない（再ログイン）", () => {
    expect(decideRosterLink("sub-a", "sub-a")).toEqual({ action: "already", sub: "sub-a" });
  });

  it("別の sub が付いていれば上書きしない", () => {
    expect(decideRosterLink("sub-a", "sub-b")).toEqual({ action: "conflict", sub: "sub-a" });
  });

  it("前後の空白は無視する", () => {
    expect(decideRosterLink("  sub-a  ", "sub-a")).toEqual({ action: "already", sub: "sub-a" });
  });
});
