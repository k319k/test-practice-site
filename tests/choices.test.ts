import { describe, expect, it } from "vitest";
import { SetSession } from "../src/engine/session";
import { emptyState, Item } from "../src/engine/types";
import { orientProblem } from "../src/engine/scoring";

const item: Item = {
  id: "eng:1",
  prompt: "create",
  answer: "を創り出す",
  choices: ["に従う", "を飾る", "を支配する", "を創り出す"],
  explanation: "を創り出す；を引き起こす",
};

describe("明示的な選択肢（学校のテストと同じ4択）", () => {
  it("習熟段階が上がっても、明示的な選択肢がある問題は選択式のままにする", () => {
    const session = new SetSession({
      size: 1,
      candidates: [{ item, state: { ...emptyState(), level: 3, asked: 3, correct: 3 } }],
      nowMs: Date.now(),
      typedEnabled: true,
      subject: "english",
      dir: "fwd",
      rng: () => 0,
    });
    const p = session.next();
    expect(p).not.toBeNull();
    expect(p!.mode).toBe("choice");
    expect(p!.choices).toEqual(item.choices);
    expect(p!.answer).toBe("を創り出す");
  });

  it("逆方向（日→英）では明示的な日本語の選択肢を使わない", () => {
    const o = orientProblem(item, "english", "rev", [item]);
    expect(o.choices).toBeUndefined();
    expect(o.prompt).toBe("を創り出す");
    expect(o.answer).toBe("create");
    const fwd = orientProblem(item, "english", "fwd", [item]);
    expect(fwd.choices).toEqual(item.choices);
  });

  it("選択肢が4つより多い問題もそのまま出す", () => {
    const five: Item = { ...item, choices: ["A", "B", "C", "D", "を創り出す"] };
    const session = new SetSession({
      size: 1,
      candidates: [{ item: five, state: emptyState() }],
      nowMs: Date.now(),
      subject: "english",
      dir: "fwd",
    });
    expect(session.next()!.choices).toEqual(five.choices);
  });
});

import { buildProblemChoices } from "../src/engine/session";
import { bookChoiceCount, parseChoiceCount, resolveChoiceCount } from "../src/lib/choiceCount";

describe("選択肢の数の設定（4択・6択）", () => {
  it("教材ごとの設定を検証して優先順に使う", () => {
    expect(parseChoiceCount(4)).toBe(4);
    expect(parseChoiceCount("6")).toBe(6);
    expect(parseChoiceCount(1)).toBeUndefined();
    expect(parseChoiceCount(17)).toBeUndefined();
    expect(parseChoiceCount("abc")).toBeUndefined();
    expect(resolveChoiceCount(undefined, 4, 6)).toBe(4);
    expect(resolveChoiceCount(undefined, undefined)).toBe(6);
    expect(bookChoiceCount({ subject: "my", items: new Array(5), choiceCount: undefined })).toBe(4);
    expect(bookChoiceCount({ subject: "english", items: new Array(5), choiceCount: undefined })).toBe(6);
    expect(bookChoiceCount({ subject: "english", items: new Array(5), choiceCount: 4 })).toBe(4);
    expect(bookChoiceCount({ subject: "english", items: [{ choices: ["A", "B", "C", "D"] }, {}] })).toBe(4);
    expect(bookChoiceCount({ subject: "english", items: [{ choices: ["A", "B", "C", "D"] }, { choices: ["A", "B", "C", "D", "E", "F"] }] })).toBe(6);
  });

  it("明示的な4択は4択のまま、6択にすると候補から2つ補う", () => {
    const explicit = ["に従う", "を飾る", "を支配する", "を創り出す"];
    const pool = ["を引き起こす", "を集める", "を運ぶ"];
    const item = { answer: "を創り出す", choices: explicit };
    expect(buildProblemChoices(item, pool, () => 0, 4)).toEqual(explicit);
    const six = buildProblemChoices(item, pool, () => 0, 6);
    expect(six).toHaveLength(6);
    expect(new Set(six).size).toBe(6);
    expect(six).toContain("を創り出す");
    for (const c of explicit) expect(six).toContain(c);
    expect(six.filter((c) => pool.includes(c))).toHaveLength(2);
  });

  it("明示的な選択肢が無い問題は4択・6択を設定どおりに作る", () => {
    const item = { answer: "を創り出す" };
    const pool = ["A", "B", "C", "D", "E", "F", "G"];
    const four = buildProblemChoices(item, pool, () => 0.3, 4);
    const six = buildProblemChoices(item, pool, () => 0.3, 6);
    expect(four).toHaveLength(4);
    expect(six).toHaveLength(6);
    expect(four).toContain("を創り出す");
    expect(six).toContain("を創り出す");
  });

  it("候補が足りないときは増やさず明示的な選択肢をそのまま出す", () => {
    const five = { answer: "を創り出す", choices: ["A", "B", "C", "D", "を創り出す"] };
    expect(buildProblemChoices(five, [], () => 0, 6)).toEqual(five.choices);
  });
});
