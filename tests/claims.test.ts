import { describe, expect, it } from "vitest";
import { attendanceNumbers, canTouchClaim, classNumber, inRanking, matchesRosterIdentity, sameFamilyName } from "../worker/claims";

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
  it("組を「3-1」で入力しても一致する", () => {
    expect(matchesRosterIdentity({ ...input, klass: "3-1" }, roster)).toBe(true);
  });
  it("名簿の組が「1」でも、入力が「3-1」なら一致する", () => {
    expect(matchesRosterIdentity({ ...input, klass: "3-1" }, { ...roster, klass: "1" })).toBe(true);
  });
  it("学年通し番号「109」と組内番号「9」を同一視する", () => {
    const r = { ...roster, schoolNo: "109" };
    expect(matchesRosterIdentity({ ...input, schoolNo: "9" }, r)).toBe(true);
    expect(matchesRosterIdentity({ ...input, schoolNo: "09" }, r)).toBe(true);
    expect(matchesRosterIdentity({ ...input, schoolNo: "109" }, r)).toBe(true);
    expect(matchesRosterIdentity({ ...input, schoolNo: "8" }, r)).toBe(false);
  });
  it("学籍番号（5桁）は下2桁が同じだけの入力では一致しない", () => {
    const r = { ...roster, schoolNo: "24041" };
    expect(matchesRosterIdentity({ ...input, schoolNo: "41" }, r)).toBe(false);
    expect(matchesRosterIdentity({ ...input, schoolNo: "24041" }, r)).toBe(true);
  });
  it("5桁の学籍番号は下2桁が同じ別の学籍番号とも一致しない", () => {
    const r = { ...roster, schoolNo: "24041" };
    expect(matchesRosterIdentity({ ...input, schoolNo: "24141" }, r)).toBe(false);
  });
  it("逆に名簿が組内番号でも学年通し番号で一致する", () => {
    expect(matchesRosterIdentity({ ...input, schoolNo: "109" }, { ...roster, schoolNo: "9" })).toBe(true);
  });
  it("全角数字や空白、学年付きの組でも一致する", () => {
    expect(matchesRosterIdentity({ grade: "３", klass: "３－１", schoolNo: "１０９", familyName: "佐藤" }, { ...roster, schoolNo: "109" })).toBe(true);
  });
  it("別学年の同じ下2桁には一致しない", () => {
    expect(matchesRosterIdentity({ ...input, grade: "2", schoolNo: "109" }, { ...roster, schoolNo: "109" })).toBe(false);
  });
  it("同学年・同じ組番号なら、組の表記が違っても仮アカウントを触れる", () => {
    expect(canTouchClaim({ grade: "3", klass: "1", name: "佐藤太郎" }, { grade: "3", klass: "3-1", name: "佐藤" })).toBe(true);
  });
  it("保存する組は 1〜4 の番号だけにする", () => {
    expect(classNumber("3-1", "3")).toBe("1");
    expect(classNumber("1", "3")).toBe("1");
    expect(classNumber("3年4組", "3")).toBe("4");
    expect(classNumber("4", "3")).toBe("4");
  });
});

describe("出席番号（名簿に列が無いので学籍番号順の位置で求める）", () => {
  const rows = [
    { id: "b", school_no: "24109", grade: "3", klass: "3-1" },
    { id: "a", school_no: "24007", grade: "3", klass: "3-1" },
    { id: "c", school_no: "24041", grade: "3", klass: "3-1" },
    { id: "d", school_no: "D1", grade: "3", klass: "3-1" },
    { id: "e", school_no: "24002", grade: "3", klass: "3-2" },
  ];
  const map = attendanceNumbers(rows);
  it("学籍番号の昇順で1から振り、数字でない番号は後ろに回す", () => {
    expect(map.get("a")).toBe("1");
    expect(map.get("c")).toBe("2");
    expect(map.get("b")).toBe("3");
    expect(map.get("d")).toBe("4");
  });
  it("組が違えば別々に1から数える", () => {
    expect(map.get("e")).toBe("1");
  });
  it("出席番号で仮登録の名簿照合ができる", () => {
    const roster = { grade: "3", klass: "3-1", schoolNo: "24109", name: "長谷川雅尚" };
    expect(matchesRosterIdentity({ grade: "3", klass: "1", schoolNo: "2", familyName: "長谷川" }, roster, "2")).toBe(true);
    expect(matchesRosterIdentity({ grade: "3", klass: "1", schoolNo: "3", familyName: "長谷川" }, roster, "2")).toBe(false);
    expect(matchesRosterIdentity({ grade: "3", klass: "1", schoolNo: "24109", familyName: "長谷川" }, roster, "2")).toBe(true);
    expect(matchesRosterIdentity({ grade: "3", klass: "1", schoolNo: "28", familyName: "長谷川" }, roster, "2")).toBe(false);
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
