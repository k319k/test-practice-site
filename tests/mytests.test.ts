import { describe, expect, it } from "vitest";
import { checkMyTest, EMOJI_PALETTE, emojiUsedBy, firstEmoji, MyTest, parseMyText } from "../src/lib/myTests";
import { buildChoices, SetSession } from "../src/engine/session";
import { emptyState } from "../src/engine/scoring";

const t = (id: string, emoji: string, title = id): MyTest => ({ id, owner: "g", title, emoji, hand: false, items: [], createdAt: 0, scope: "self", mine: true });

describe("自作テストの絵文字（Gemini 改善点3）", () => {
  it("パレットは24〜30種で、すべて1つの絵文字", () => {
    expect(EMOJI_PALETTE.length).toBeGreaterThanOrEqual(24);
    expect(EMOJI_PALETTE.length).toBeLessThanOrEqual(30);
    expect(new Set(EMOJI_PALETTE).size).toBe(EMOJI_PALETTE.length);
    for (const e of EMOJI_PALETTE) expect(firstEmoji(e), e).toBe(e);
  });
  it("任意の1絵文字は受け、文字・複数・空は断る", () => {
    expect(firstEmoji("🍎")).toBe("🍎");
    expect(firstEmoji("👨‍👩‍👧")).toBe("👨‍👩‍👧");
    expect(firstEmoji("あ")).toBeNull();
    expect(firstEmoji("🍎🍊")).toBeNull();
    expect(firstEmoji("")).toBeNull();
    expect(firstEmoji("A")).toBeNull();
  });
  it("使用中の絵文字は異体字セレクタの違いを無視して見つける", () => {
    const list = [t("a", "✏️"), t("b", "📚")];
    expect(emojiUsedBy(list, "✏")?.id).toBe("a");
    expect(emojiUsedBy(list, "🌱")).toBeUndefined();
    expect(emojiUsedBy(list, "✏️", "a")).toBeUndefined();
  });
  it("保存時にも重複を断る（画面を迂回しても通らない）", () => {
    const list = [t("a", "📚", "英語")];
    const r = checkMyTest(list, { title: "社会", emoji: "📚", itemCount: 3 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toContain("英語");
    expect(checkMyTest(list, { title: "社会", emoji: "🌍", itemCount: 3 }).ok).toBe(true);
    expect(checkMyTest(list, { id: "a", title: "英語2", emoji: "📚", itemCount: 3 }).ok).toBe(true);
    expect(checkMyTest(list, { title: "", emoji: "🌍", itemCount: 3 }).ok).toBe(false);
    expect(checkMyTest(list, { title: "x", emoji: "🌍", itemCount: 0 }).ok).toBe(false);
    expect(checkMyTest(list, { title: "x", emoji: "あ", itemCount: 1 }).ok).toBe(false);
  });
});

describe("自作テストの取込（設計書 6.5）", () => {
  it("CSV・表の貼り付けを読み、見出し行と重複・不足を報告する", () => {
    const r = parseMyText("問題,答え,単元,固定ID\n1+1,2,算数\n首都,\"東京,日本\"\n1+1,2\nだけ\n");
    expect(r.items.map((i) => [i.prompt, i.answer])).toEqual([["1+1", "2"], ["首都", "東京,日本"]]);
    expect(r.errors.map((e) => e.line)).toEqual([4, 5]);
    expect(parseMyText("a\tb\nc\td").items).toHaveLength(2);
  });
  it("固定IDが同じなら重複、空は誤り", () => {
    expect(parseMyText("a,b,,x1\nc,d,,x1").items).toHaveLength(1);
    expect(parseMyText("").errors).toHaveLength(1);
  });
  it("6件未満は4択または入力式、手書きは書き込み（6.5）", () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ no: i + 1, prompt: `q${i}`, answer: `a${i}` }));
    const session = (n: number, hand = false) =>
      new SetSession({
        size: Math.min(n, 5),
        candidates: items(n).map((it) => ({ item: { id: String(it.no), prompt: it.prompt, answer: it.answer }, state: emptyState() })),
        nowMs: 0,
        subject: "my",
        hand,
      });
    expect(session(3).next()?.mode).toBe("typed");
    const five = session(5).next()!;
    expect(five.mode).toBe("choice");
    // 5件でも4択（正解＋3件）にする
    expect(buildChoices(five.item, five.answerPool, () => 0.5, 4)).toHaveLength(4);
    expect(session(5, true).next()?.mode).toBe("writing");
  });

  it("絵文字が空でも保存でき、入力されたときだけ1文字の絵文字を確認する", () => {
    const list = [t("a", "📚", "英語")];
    expect(checkMyTest(list, { title: "社会", emoji: "", itemCount: 3 }).ok).toBe(true);
    expect(checkMyTest(list, { title: "社会", emoji: "あ", itemCount: 3 }).ok).toBe(false);
    const ok = checkMyTest(list, { title: "理科", emoji: "📚", itemCount: 1 });
    expect(ok.ok).toBe(false);
    if (!ok.ok) expect(ok.message).toContain("📚");
  });
});
