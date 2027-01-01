import { describe, expect, it } from "vitest";
import { genMath, mathChoices, parseGen } from "../src/engine/math";
import { SetSession } from "../src/engine/session";
import { emptyState } from "../src/engine/types";
import book from "../public/data/math.json";

const items = (book as Array<{ items: Array<{ no: number; prompt: string; answer: string; gen: string }> }>)[0].items;

describe("数学の選択式の正誤判定（監査の回帰）", () => {
  it("ansLabel 付きの答えでも choiceAnswer が選択肢の1つと一致する", () => {
    const labelled = items.filter((i) => JSON.parse(i.gen).ansLabel);
    expect(labelled.length).toBeGreaterThan(0);
    for (const it of labelled) {
      const tpl = parseGen(it.gen)!;
      for (const seed of [1, 42, 12345, 987654321]) {
        const g = genMath(tpl, seed);
        const choices = mathChoices(g, seed);
        const choiceAnswer = g.kind === "expr" ? g.answer : g.answerText;
        expect(choices).toContain(choiceAnswer);
        if (g.kind !== "expr") expect(g.answer).not.toBe(choiceAnswer);
      }
    }
  });

  it("SetSession は数学の選択式に choiceAnswer を付ける", () => {
    const item = items.find((i) => JSON.parse(i.gen).ansLabel)!;
    const s = new SetSession({
      size: 1,
      candidates: [{ item: { id: String(item.no), prompt: item.prompt, answer: item.answer, gen: item.gen }, state: emptyState() }],
      nowMs: Date.now(),
      subject: "math",
      typedEnabled: false,
      rng: () => 0.42,
    });
    const p = s.next()!;
    expect(p.mode).toBe("choice");
    expect(p.choiceAnswer).toBeDefined();
    expect(p.choices).toContain(p.choiceAnswer);
  });
});

describe("中断復帰の served 履歴（監査の回帰）", () => {
  it("snapshot が各問の再出題フラグを返し、restore が位置と件数を引き継ぐ", () => {
    const mk = () =>
      new SetSession({
        size: 5,
        candidates: Array.from({ length: 5 }, (_, i) => ({
          item: { id: String(i + 1), prompt: `q${i + 1}`, answer: `a${i + 1}` },
          state: emptyState(),
        })),
        nowMs: Date.now(),
      });
    const first = mk();
    const shown = [first.next()!, first.next()!];
    const snap = first.snapshot();
    expect(snap.servedRetries).toEqual([false, false]);

    const second = mk();
    second.restore({ ...snap, servedIds: snap.servedIds, initialServed: 2, servedRetries: [false, true], current: null });
    expect(second.servedCount).toBe(2);
    expect(second.snapshot().servedRetries).toEqual([false, true]);
    expect(shown).toHaveLength(2);
  });
});
