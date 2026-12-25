import { describe, expect, it } from "vitest";
import { displayName, formatClass } from "../src/lib/display";

describe("画面に出す名前", () => {
  it("ニックネームがあればニックネームだけを出す", () => {
    expect(displayName({ nickname: "ほし" })).toBe("ほし");
  });
  it("ニックネームが無ければ本名を出さない", () => {
    expect(displayName({ nickname: null })).toBe("名無し");
    expect(displayName({ nickname: "  " })).toBe("名無し");
  });
});

describe("学年・組の表示", () => {
  it("学年と組番号を 3-1 の形にする", () => expect(formatClass("3", "1")).toBe("3-1"));
  it("組が 3-1 形式でも 3-3-1 にしない", () => expect(formatClass("3", "3-1")).toBe("3-1"));
  it("全角数字でも 3-1 の形にする", () => expect(formatClass("３", "３－１")).toBe("3-1"));
  it("数値でない組はそのまま", () => expect(formatClass("3", "A")).toBe("3年A"));
});
