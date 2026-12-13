import { describe, expect, it } from "vitest";
import { evalExpr, genMath, mathChoices, mulberry32, MATH_GROUPS, parseGen, newSeed } from "../src/engine/math";
import { SetSession } from "../src/engine/session";
import { emptyState } from "../src/engine/types";
import { parseNumberLoose } from "../src/engine/scoring";
import book from "../public/data/math.json";

const items = (book as Array<{ items: Array<{ no: number; prompt: string; answer: string; gen: string }> }>)[0].items;
const tpls = items.map((i) => ({ no: i.no, tpl: parseGen(i.gen)! }));

describe("数学の乱数と式（設計書 6.4）", () => {
  it("Mulberry32 は同じ種から同じ列、違う種なら違う列", () => {
    const a = mulberry32(42), b = mulberry32(42), c = mulberry32(43);
    const xs = [a(), a(), a()], ys = [b(), b(), b()], zs = [c(), c(), c()];
    expect(xs).toEqual(ys);
    expect(xs).not.toEqual(zs);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });
  it("式は eval を使わずに計算し、危ない入力は計算しない", () => {
    expect(evalExpr("2+3*4", {})).toBe(14);
    expect(evalExpr("-(a+b)*2", { a: 1, b: 2 })).toBe(-6);
    expect(evalExpr("max(r,t)+comb(5,2)", { r: 3, t: 7 })).toBe(17);
    expect(() => evalExpr("constructor", {})).toThrow();
    expect(() => evalExpr("process.exit(1)", {})).toThrow();
    expect(() => evalExpr("alert(1)", {})).toThrow();
    expect(() => evalExpr("__proto__", {})).toThrow();
    expect(() => evalExpr("toString()", {})).toThrow();
  });
});

describe("数学の教材データ", () => {
  it("15種類あり、4つの分野のどれかに属す", () => {
    expect(items).toHaveLength(15);
    for (const { tpl } of tpls) {
      expect(tpl.groups.length).toBeGreaterThan(0);
      for (const g of tpl.groups) expect(MATH_GROUPS.map((x) => x.id)).toContain(g);
    }
    for (const g of MATH_GROUPS) expect(tpls.some((t) => t.tpl.groups.includes(g.id))).toBe(true);
  });
  it("壊れた gen は読まない", () => {
    expect(parseGen("{")).toBeNull();
    expect(parseGen('{"q":1}')).toBeNull();
    expect(parseGen(undefined)).toBeNull();
  });
});

describe("問題の生成", () => {
  it("同じ種なら同じ問題・同じ選択肢（再出題で数値が変わらない）", () => {
    for (const { tpl } of tpls) {
      for (const seed of [1, 7, 12345, 4294967295]) {
        const a = genMath(tpl, seed), b = genMath(tpl, seed);
        expect(a).toEqual(b);
        expect(mathChoices(a, seed)).toEqual(mathChoices(b, seed));
      }
    }
  });
  it("種が違えば（ほとんどの場合）問題が変わる", () => {
    for (const { tpl } of tpls) {
      const set = new Set<string>();
      for (let s = 1; s <= 30; s++) set.add(genMath(tpl, s * 7919).prompt);
      expect(set.size).toBeGreaterThan(3);
    }
  });
  it("全型・多数の種で、正解を含む4択が重複なく作れる", () => {
    for (const { tpl } of tpls) {
      for (let s = 1; s <= 200; s++) {
        const g = genMath(tpl, s * 104729);
        expect(g.wrongs.length, `${tpl.id} seed=${s * 104729}`).toBe(3);
        const all = mathChoices(g, s);
        expect(all).toHaveLength(4);
        expect(new Set(all).size).toBe(4);
        expect(all).toContain(g.answerText);
        expect(g.prompt).not.toMatch(/\{|\}|NaN|undefined/);
      }
    }
  });
  it("数値の型は値で判定でき、分数・小数・全角マイナスの同値を許す", () => {
    const tpl = tpls.find((t) => t.tpl.id === "mfrac")!.tpl;
    const g = genMath(tpl, 99);
    expect(g.kind).toBe("num");
    const text = g.answerText.replace("−", "-");
    expect(parseNumberLoose(text)).toBeCloseTo(g.value, 9);
    expect(parseNumberLoose("−1/2")).toBe(-0.5);
    expect(parseNumberLoose("－３")).toBe(-3);
    expect(parseNumberLoose("0.5")).toBe(0.5);
    expect(parseNumberLoose("1/0")).toBeNull();
  });
  it("式を答える型（因数分解など）は選択肢のみ", () => {
    const exprs = tpls.filter((t) => t.tpl.kind === "expr");
    expect(exprs.length).toBeGreaterThan(0);
    const s = new SetSession({ size: 5, candidates: items.filter((i) => parseGen(i.gen)!.kind === "expr").map((i) => ({ item: { id: String(i.no), prompt: i.prompt, answer: i.answer, gen: i.gen }, state: { ...emptyState(), level: 3 } })), nowMs: Date.now(), typedEnabled: true, subject: "math" });
    for (let i = 0; i < 5; i++) {
      const p = s.next()!;
      expect(p.mode).toBe("choice");
      expect(p.choices).toHaveLength(4);
    }
  });
});

describe("セット内の再出題で同じ問題が出る（6.4 / Gemini 改善点1）", () => {
  it("誤答した問題は2〜4問後に、同じ種・同じ数値・同じ選択肢で出る", () => {
    const cands = items.map((i) => ({ item: { id: String(i.no), prompt: i.prompt, answer: i.answer, gen: i.gen }, state: emptyState() }));
    const s = new SetSession({ size: 10, candidates: cands, nowMs: Date.now(), typedEnabled: false, subject: "math", rng: mulberry32(5) });
    const first = s.next()!;
    expect(first.seed).toBeTypeOf("number");
    s.answer(first, emptyState(), false, 3000);
    let again = null as ReturnType<SetSession["next"]>;
    for (let i = 0; i < 6 && !again; i++) {
      const p = s.next()!;
      if (p.retry && p.item.id === first.item.id) again = p;
      else s.answer(p, emptyState(), true, 3000);
    }
    expect(again).not.toBeNull();
    expect(again!.seed).toBe(first.seed);
    expect(again!.prompt).toBe(first.prompt);
    expect(again!.answer).toBe(first.answer);
    expect(again!.choices).toEqual(first.choices);
  });
  it("中断→再開でも、表示していた問題と再出題の予約は同じ種で復元される", () => {
    const cands = items.map((i) => ({ item: { id: String(i.no), prompt: i.prompt, answer: i.answer, gen: i.gen }, state: emptyState() }));
    const s = new SetSession({ size: 10, candidates: cands, nowMs: Date.now(), typedEnabled: false, subject: "math", rng: mulberry32(9) });
    const a = s.next()!;
    s.answer(a, emptyState(), false, 3000);
    const b = s.next()!;
    const snap = JSON.parse(JSON.stringify(s.snapshot()));
    expect(snap.retries[0].seed).toBe(a.seed);
    expect(snap.current.seed).toBe(b.seed);
    const r = new SetSession({ size: 10, candidates: cands, nowMs: Date.now(), typedEnabled: false, subject: "math", rng: mulberry32(1) });
    r.restore({ ...snap, initialServed: 1 });
    const resumed = r.next()!;
    expect(resumed.seed).toBe(b.seed);
    expect(resumed.prompt).toBe(b.prompt);
  });
  it("newSeed は 0〜2^32-1 の整数", () => {
    for (let i = 0; i < 50; i++) {
      const v = newSeed();
      expect(Number.isInteger(v) && v >= 0 && v <= 4294967295).toBe(true);
    }
  });
});
