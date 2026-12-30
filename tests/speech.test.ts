import { describe, expect, it } from "vitest";
import { speechTarget } from "../src/lib/speech";

describe("読み上げの対象", () => {
  it("英単語は英→日でも日→英でも、英語の見出し語を en-US で読む", () => {
    expect(speechTarget("english", "achieve", "達成する")).toEqual({ text: "achieve", lang: "en-US" });
    expect(speechTarget("english", "achieve", "達成する")).toEqual({ text: "achieve", lang: "en-US" });
  });
  it("漢字・数学は答えを ja-JP で読む", () => {
    expect(speechTarget("kanji", "亜鉛", "あえん")).toEqual({ text: "あえん", lang: "ja-JP" });
    expect(speechTarget("math", "1+1", "2")).toEqual({ text: "2", lang: "ja-JP" });
  });
});
