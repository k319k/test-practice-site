import { describe, expect, it } from "vitest";
import { checkNickname, checkNotice, csvCell, pseudonymId, toCsv } from "../worker/account";

const who = { name: "佐藤太郎", schoolNo: "30101" };

describe("ニックネーム（設計書 4.5）", () => {
  it("ふつうの名前は通る", () => expect(checkNickname("ほし", who)).toEqual({ ok: true, value: "ほし" }));
  it("全角英数は半角にそろえる", () => expect(checkNickname("Ｔａｒｏ", who)).toEqual({ ok: true, value: "Taro" }));
  it("12文字まで", () => {
    expect(checkNickname("あ".repeat(12), who).ok).toBe(true);
    expect(checkNickname("あ".repeat(13), who).ok).toBe(false);
  });
  it("空は拒否", () => expect(checkNickname("  ", who).ok).toBe(false));
  it("本名（姓・名）を含むものは拒否", () => {
    expect(checkNickname("佐藤", who).ok).toBe(false);
    expect(checkNickname("たろう太郎", who).ok).toBe(false);
    expect(checkNickname("佐藤太郎", who).ok).toBe(false);
  });
  it("学籍番号と数字だけは拒否", () => {
    expect(checkNickname("30101", who).ok).toBe(false);
    expect(checkNickname("ひろ30101", who).ok).toBe(false);
    expect(checkNickname("123", who).ok).toBe(false);
  });
  it("不適切な語は拒否", () => expect(checkNickname("しねしね", who).ok).toBe(false));
  it("タグに使う記号は拒否", () => expect(checkNickname("<b>x", who).ok).toBe(false));
  it("文字列以外は拒否", () => expect(checkNickname(12 as never, who).ok).toBe(false));
});

describe("お知らせの入力検査", () => {
  it("通常・重要を受ける", () => {
    expect(checkNotice({ body: "あした", importance: "important" })).toMatchObject({ ok: true, importance: "important" });
    expect(checkNotice({ body: "あした" })).toMatchObject({ ok: true, importance: "normal", title: null });
  });
  it("空・長すぎる本文・不明な重要度は拒否", () => {
    expect(checkNotice({ body: "  " }).ok).toBe(false);
    expect(checkNotice({ body: "あ".repeat(501) }).ok).toBe(false);
    expect(checkNotice({ body: "x", importance: "urgent" }).ok).toBe(false);
    expect(checkNotice(null).ok).toBe(false);
  });
  it("題名は40文字に切る", () => {
    const r = checkNotice({ body: "x", title: "あ".repeat(60) });
    expect(r.ok && r.title?.length).toBe(40);
  });
});

describe("研究用の仮名ID（設計書 11.5）", () => {
  it("同じ利用者・同じ鍵なら同じID。鍵か利用者が違えば別のID", async () => {
    const a = await pseudonymId("k1", "u1");
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(await pseudonymId("k1", "u1")).toBe(a);
    expect(await pseudonymId("k2", "u1")).not.toBe(a);
    expect(await pseudonymId("k1", "u2")).not.toBe(a);
  });
  it("IDから利用者IDは読み取れない", async () => expect(await pseudonymId("k", "demo-3-1-1")).not.toContain("demo"));
});

describe("CSV", () => {
  it("式として解釈される先頭文字を無害化する", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("@a")).toBe("'@a");
    expect(csvCell("-1")).toBe("'-1");
  });
  it("カンマ・引用符・改行は囲む", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });
  it("見出し＋行をCRLFで連ねる", () => expect(toCsv(["a", "b"], [[1, "x"]])).toBe("a,b\r\n1,x\r\n"));
});
