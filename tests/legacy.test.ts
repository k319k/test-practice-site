import { describe, expect, it } from "vitest";
import { legacyKey, matchLegacy, summarizeMatch } from "../worker/legacy";

/**
 * 設計書 12.3 段階1: 旧進捗を新しい項目IDへ対応づける（旧キー＝問題文と答えから
 * 計算した値で照合）。照合できない行は一覧にして人が確認する。
 */

describe("旧キーの正規化", () => {
  it("空白と全角スペースを無視する", () => {
    expect(legacyKey(" 亜 鉛 ", "アエン")).toBe(legacyKey("亜鉛", "アエン"));
  });
  it("全角英数を半角に揃える（NFKC）", () => {
    expect(legacyKey("ａｃｈｉｅｖｅ", "達成する")).toBe(legacyKey("achieve", "達成する"));
  });
  it("問題文と答えの区切りが無いと別物になる", () => {
    expect(legacyKey("ab", "c")).not.toBe(legacyKey("a", "bc"));
  });
});

const items = [
  { id: "3-1:1", book_id: "3-1", prompt: "アエン", answer: "亜鉛" },
  { id: "3-1:2", book_id: "3-1", prompt: "アリュウ", answer: "亜流" },
  { id: "sample-en:1", book_id: "sample-en", prompt: "achieve", answer: "達成する" },
  // 同じ問題文・答えが別のブックにもある（曖昧になる例）
  { id: "3-2:9", book_id: "3-2", prompt: "アエン", answer: "亜鉛" },
];

describe("旧進捗の照合（12.3）", () => {
  it("一致する1件は紐づく", () => {
    const r = matchLegacy([{ key: legacyKey("アリュウ", "亜流") }], items);
    expect(r.matched.map((m) => m.itemId)).toEqual(["3-1:2"]);
    expect(r.unmatched).toHaveLength(0);
    expect(r.ambiguous).toHaveLength(0);
  });

  it("一致しない行は一覧に残る（勝手に捨てない）", () => {
    const r = matchLegacy([{ key: legacyKey("存在しない", "問題") }], items);
    expect(r.unmatched).toHaveLength(1);
    expect(r.matched).toHaveLength(0);
  });

  it("同じキーが複数あると自動で決めず ambiguous に回す", () => {
    const r = matchLegacy([{ key: legacyKey("アエン", "亜鉛") }], items);
    expect(r.ambiguous).toHaveLength(1);
    expect(r.ambiguous[0].itemIds.sort()).toEqual(["3-1:1", "3-2:9"]);
  });

  it("ブックが分かっていれば、その中だけで一意に決まる", () => {
    const r = matchLegacy([{ key: legacyKey("アエン", "亜鉛"), bookId: "3-2" } as never], items);
    expect(r.matched.map((m) => m.itemId)).toEqual(["3-2:9"]);
  });

  it("全角・空白入りの旧キーでも一致する", () => {
    const r = matchLegacy([{ key: legacyKey(" ａｃｈｉｅｖｅ ", " 達成する") }], items);
    expect(r.matched.map((m) => m.itemId)).toEqual(["sample-en:1"]);
  });

  it("件数の集計が合い、ambiguous が残ると未完了", () => {
    const r = matchLegacy(
      [
        { key: legacyKey("アリュウ", "亜流") },
        { key: legacyKey("アエン", "亜鉛") },
        { key: legacyKey("無い", "問題") },
      ],
      items,
    );
    const s = summarizeMatch(r);
    expect(s).toMatchObject({ total: 3, matched: 1, unmatched: 1, ambiguous: 1, ok: false });
  });
});
