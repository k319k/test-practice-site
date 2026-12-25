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
