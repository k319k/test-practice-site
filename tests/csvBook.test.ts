import { describe, expect, it } from "vitest";
import { parseChoiceCsv } from "../src/lib/csvBook";

describe("選択肢付きCSVの読み込み", () => {
  const header = "番号,単語,意味,選択肢1,選択肢2,選択肢3,選択肢4,正解番号,正解,Section";
  const csv = [
    header,
    '1,create,を創り出す；を引き起こす,に従う,を飾る,を支配する,を創り出す,4,を創り出す,1',
    '2,"comma, word",意味A；意味B,"選択, A",選択B,選択C,選択D,1,"選択, A",2',
    '3,quote,"引用 ""テスト""",A,B,C,D,3,C,2',
  ].join("\r\n");

  it("見出しから選択肢の列を読み、並び順とSectionを保持する", () => {
    const r = parseChoiceCsv(csv, { id: "eng-1", title: "英単語" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.book.items).toHaveLength(3);
    expect(r.sections).toEqual([1, 2]);
    expect(r.book.items[0]).toMatchObject({
      no: 1,
      prompt: "create",
      answer: "を創り出す",
      group_no: 1,
      choices: ["に従う", "を飾る", "を支配する", "を創り出す"],
      explanation: "を創り出す；を引き起こす",
    });
    expect(r.book.items[1]).toMatchObject({
      no: 2,
      prompt: "comma, word",
      answer: "選択, A",
      choices: ["選択, A", "選択B", "選択C", "選択D"],
      group_no: 2,
      explanation: "意味A；意味B",
    });
    expect(r.book.items[2]).toMatchObject({ prompt: "quote", choices: ["A", "B", "C", "D"], explanation: "引用 \"テスト\"" });
  });

  it("選択肢が4つでなくても見出しの数だけ読む", () => {
    const text = "番号,単語,選択肢1,選択肢2,選択肢3,選択肢4,選択肢5,正解番号\n1,alpha,a,b,c,d,e,5";
    const r = parseChoiceCsv(text, { id: "x", title: "x" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.book.items[0].choices).toHaveLength(5);
      expect(r.book.items[0].answer).toBe("e");
    }
  });

  it("1900問・19セクションを固定値なしで読める", () => {
    const lines = [header];
    for (let i = 1; i <= 1900; i++) {
      const section = Math.ceil(i / 100);
      lines.push(`${i},word${i},意味${i},誤答A,誤答B,誤答C,意味${i},4,意味${i},${section}`);
    }
    const r = parseChoiceCsv(lines.join("\n"), { id: "target", title: "1900" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.book.items).toHaveLength(1900);
    expect(r.sections).toHaveLength(19);
    expect(r.book.items[1899]).toMatchObject({ no: 1900, group_no: 19, answer: "意味1900" });
  });

  it("正解番号と正解の不一致・重複選択肢・壊れた引用符を拒否する", () => {
    const mismatch = [header, "1,w,意味,a,b,c,d,1,d,1"].join("\n");
    expect(parseChoiceCsv(mismatch, { id: "x", title: "x" }).ok).toBe(false);

    const dup = [header, "1,w,意味,a,a,c,d,1,a,1"].join("\n");
    expect(parseChoiceCsv(dup, { id: "x", title: "x" }).ok).toBe(false);

    const broken = [header, '1,"w,意味,a,b,c,d,1,a,1'].join("\n");
    expect(parseChoiceCsv(broken, { id: "x", title: "x" }).ok).toBe(false);

    const missing = [header, "1,w,意味,a,b,c,d,1,z,1"].join("\n");
    const r = parseChoiceCsv(missing, { id: "x", title: "x" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("2行目");
  });
});
