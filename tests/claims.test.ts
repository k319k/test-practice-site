import { describe, expect, it } from "vitest";
import { canTouchClaim, inRanking, matchesRosterIdentity, sameFamilyName } from "../worker/claims";

/**
 * 設計書 10.3 / T-S16: 仮アカウントの可視範囲と「自分です」の判定。
 * IDを当てられても、同学年・同クラス・姓が一致する相手しか触れないこと。
 * 一覧の条件と resolve の条件が同じ規則であることを固定する。
 */

const me = { grade: "3", klass: "1", name: "佐藤太郎" };

describe("姓の一致（名簿はフルネーム、仮登録は姓だけ）", () => {
  it("佐藤太郎 と 佐藤 は同じ姓", () => expect(sameFamilyName("佐藤太郎", "佐藤")).toBe(true));
  it("佐藤 と 佐藤太郎 も同じ姓", () => expect(sameFamilyName("佐藤", "佐藤太郎")).toBe(true));
  it("同じフルネーム同士", () => expect(sameFamilyName("佐藤太郎", "佐藤太郎")).toBe(true));
  it("鈴木 は別人", () => expect(sameFamilyName("佐藤太郎", "鈴木")).toBe(false));
  it("佐々木 は別人（「佐」だけの一致は認めない）", () => expect(sameFamilyName("佐藤太郎", "佐々木")).toBe(false));
  it("1文字だけの姓では判定しない", () => expect(sameFamilyName("佐藤太郎", "佐")).toBe(false));
  it("空は一致しない", () => expect(sameFamilyName("佐藤太郎", "")).toBe(false));
});

describe("仮アカウントの統合・破棄の範囲（10.3 / T-S16）", () => {
  it("姓だけの仮アカウントは見える", () => {
    expect(canTouchClaim(me, { grade: "3", klass: "1", name: "佐藤" })).toBe(true);
  });
  it("同じ学年・クラスの他人（鈴木）は触れない", () => {
    expect(canTouchClaim(me, { grade: "3", klass: "1", name: "鈴木" })).toBe(false);
  });
  it("姓の1文字が近い他人（佐々木）は触れない", () => {
    expect(canTouchClaim(me, { grade: "3", klass: "1", name: "佐々木" })).toBe(false);
  });
  it("別クラスの同じ姓は触れない", () => {
    expect(canTouchClaim(me, { grade: "3", klass: "2", name: "佐藤" })).toBe(false);
  });
  it("別学年の同じ姓は触れない", () => {
    expect(canTouchClaim(me, { grade: "2", klass: "1", name: "佐藤" })).toBe(false);
  });
  it("名簿にフルネーム、仮登録にフルネームでも一致する", () => {
    expect(canTouchClaim({ ...me, name: "佐藤" }, { grade: "3", klass: "1", name: "佐藤太郎" })).toBe(true);
  });
  it("姓が空の仮アカウントは触れない", () => {
    expect(canTouchClaim(me, { grade: "3", klass: "1", name: null })).toBe(false);
  });
});

describe("個人端末の仮登録名簿照合（10.3）", () => {
  const input = { grade: "3", klass: "1", schoolNo: "D1", familyName: "佐藤" };
  const roster = { grade: "3", klass: "3-1", schoolNo: "D1", name: "佐藤太郎" };

  it("番号・学年・組・姓が一致する", () => {
    expect(matchesRosterIdentity(input, roster)).toBe(true);
  });
  it("番号が別人なら他項目が一致しても不可", () => {
    expect(matchesRosterIdentity({ ...input, schoolNo: "D2" }, roster)).toBe(false);
  });
  it("学年または組が一致しなければ不可", () => {
    expect(matchesRosterIdentity({ ...input, klass: "2" }, roster)).toBe(false);
  });
  it("姓が一致しなければ不可", () => {
    expect(matchesRosterIdentity({ ...input, familyName: "鈴木" }, roster)).toBe(false);
  });
});

describe("仮アカウントは集計に入れない（10.3）", () => {
  it("仮（provisional）は個人ランキングに入らない", () => {
    expect(inRanking({ status: "provisional", role: "student", rankOptIn: true })).toBe(false);
  });
  it("仮（provisional）はクラス集計に入らない", () => {
    expect(inRanking({ status: "provisional", role: "student", rankOptIn: false })).toBe(false);
  });
  it("本人（active）で参加を選んだ人だけ入る", () => {
    expect(inRanking({ status: "active", role: "student", rankOptIn: true })).toBe(true);
  });
  it("教員は個人ランキングに入らない", () => {
    expect(inRanking({ status: "active", role: "teacher", rankOptIn: true })).toBe(false);
  });
});
