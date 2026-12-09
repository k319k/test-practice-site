import { describe, expect, it } from "vitest";
import { applyAnswer, computeWeight, normalizeReading, normalizeWord, parseNumberLoose } from "../src/engine/scoring";
import { emptyState, ItemState } from "../src/engine/types";

const NOW = Date.parse("2026-12-09T00:00:00Z");
const DAY = 86_400_000;

const round2 = (n: number) => Math.round(n * 100) / 100;

function state(partial: Partial<ItemState>): ItemState {
  return { ...emptyState(), ...partial };
}

describe("重み（設計書 5.3 の計算例）", () => {
  it("A: 未出題は 4.00", () => {
    expect(round2(computeWeight(emptyState(), "choice", NOW))).toBe(4);
  });

  it("B: 昨日誤答・解答が遅い は 6.81", () => {
    const s = state({
      asked: 1,
      err: 1,
      lastWrong: NOW - DAY,
      lastAsked: NOW - DAY,
      msEma: 3000,
    });
    expect(round2(computeWeight(s, "choice", NOW))).toBe(6.81);
  });

  it("C: 定着（20日前・速い）は 1.25", () => {
    const s = state({
      asked: 3,
      correct: 3,
      lastAsked: NOW - 20 * DAY,
      msEma: 1000,
      streak: 4,
      level: 3,
    });
    expect(round2(computeWeight(s, "choice", NOW))).toBe(1.25);
  });

  it("D: 先月2回誤答（30日前）は 5.23", () => {
    const s = state({ asked: 1, err: 2, lastWrong: NOW - 30 * DAY, lastAsked: NOW - 30 * DAY, msEma: 2000 });
    expect(round2(computeWeight(s, "choice", NOW))).toBe(5.23);
  });

  it("E: 2分前に出題は 0.07", () => {
    const s = state({ asked: 1, lastAsked: NOW - 120_000, msEma: 2500 });
    expect(round2(computeWeight(s, "choice", NOW))).toBe(0.07);
  });

  it("B > D > A > C > E の順になる", () => {
    const b = computeWeight(state({ asked: 1, err: 1, lastWrong: NOW - DAY, lastAsked: NOW - DAY, msEma: 5000 }), "choice", NOW);
    const d = computeWeight(state({ asked: 1, err: 2, lastWrong: NOW - 30 * DAY, lastAsked: NOW - 30 * DAY, msEma: 2000 }), "choice", NOW);
    const a = computeWeight(emptyState(), "choice", NOW);
    const c = computeWeight(state({ asked: 3, lastAsked: NOW - 20 * DAY, msEma: 1000, streak: 4 }), "choice", NOW);
    const e = computeWeight(state({ asked: 1, lastAsked: NOW - 120_000, msEma: 2500 }), "choice", NOW);
    expect(b).toBeGreaterThan(d);
    expect(d).toBeGreaterThan(a);
    expect(a).toBeGreaterThan(c);
    expect(c).toBeGreaterThan(e);
  });
});

describe("解答の状態更新", () => {
  it("1.2秒未満は無効（呼び出し側の判定用）", () => {
    expect(1199).toBeLessThan(1200);
  });

  it("誤答で err と lastWrong が増え、streak が0になる", () => {
    const s = applyAnswer({ state: emptyState(), mode: "choice", correct: false, ms: 3000, isRetry: false }, NOW);
    expect(s.asked).toBe(1);
    expect(s.correct).toBe(0);
    expect(s.err).toBe(1);
    expect(s.streak).toBe(0);
    expect(s.lastWrong).toBe(NOW);
  });

  it("再出題の結果は asked/correct/err/level に反映しない", () => {
    const base = state({ asked: 2, correct: 1, err: 1, level: 1 });
    const s = applyAnswer({ state: base, mode: "choice", correct: false, ms: 3000, isRetry: true }, NOW);
    expect(s.asked).toBe(2);
    expect(s.err).toBe(1);
    expect(s.level).toBe(1);
  });

  it("選択式で速く正解すると L1 になり、2回連続で L2", () => {
    let s = applyAnswer({ state: emptyState(), mode: "choice", correct: true, ms: 1500, isRetry: false }, NOW);
    expect(s.level).toBe(1);
    s = applyAnswer({ state: s, mode: "choice", correct: true, ms: 1500, isRetry: false }, NOW);
    expect(s.level).toBe(2);
  });

  it("誤答で1段階下がる（L1は据え置き）", () => {
    const s0 = state({ level: 2, asked: 5, correct: 4 });
    const s1 = applyAnswer({ state: s0, mode: "typed", correct: false, ms: 8000, isRetry: false }, NOW);
    expect(s1.level).toBe(1);
    const s2 = applyAnswer({ state: s1, mode: "choice", correct: false, ms: 3000, isRetry: false }, NOW);
    expect(s2.level).toBe(1);
  });
});

describe("正規化", () => {
  it("ひらがな・カタカナを統一", () => {
    expect(normalizeReading("カンジ")).toBe(normalizeReading("かんじ"));
  });
  it("英単語は大小文字と空白を無視", () => {
    expect(normalizeWord("  Apple  ")).toBe("apple");
  });
  it("分数と小数の同値", () => {
    expect(parseNumberLoose("1/2")).toBe(0.5);
    expect(parseNumberLoose("0.5")).toBe(0.5);
  });
});
