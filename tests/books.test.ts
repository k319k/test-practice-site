import { describe, expect, it } from "vitest";
import { booksNeedingFetch, loadBooks, mergeServerBooks, normalizeBookSubject } from "../src/lib/books";
import type { Book } from "../src/lib/types";

const book = (id: string, version: number, answer = "old"): Book =>
  ({ id, subject: "english", kind: "wordbook", title: id, version, items: [{ no: 1, prompt: "achieve", answer }] }) as Book;

describe("サーバー教材の取り込み", () => {
  it("同梱版と同じ版の本は取りに行かず、版が違う本と未同梱の本だけ取りに行く", () => {
    const local = [book("3-1", 1), book("sample-en", 1)];
    const meta = [
      { id: "3-1", version: 1 },
      { id: "sample-en", version: 2 },
      { id: "imported", version: 1 },
    ];
    expect(booksNeedingFetch(local, meta)).toEqual(["sample-en", "imported"]);
  });

  it("更新版で同梱版を置き換え、追加分を先頭に足す（同梱の並びは保つ）", () => {
    const local = [book("3-1", 1), book("sample-en", 1)];
    const fetched = [book("sample-en", 2, "new"), book("imported", 1, "added")];
    const merged = mergeServerBooks(local, fetched);
    expect(merged.map((b) => b.id)).toEqual(["imported", "3-1", "sample-en"]);
    expect(merged.find((b) => b.id === "sample-en")?.version).toBe(2);
    expect(merged.find((b) => b.id === "sample-en")?.items[0].answer).toBe("new");
    expect(merged.find((b) => b.id === "3-1")?.items[0].answer).toBe("old");
  });
});

describe("教材の並びと教科の補正", () => {
  it("漢字の先頭は①ではなく冬休み明け（サーバーの並びと同じ）", async () => {
    const books = await loadBooks();
    const kanji = books.filter((b) => b.subject === "kanji");
    expect(kanji[0]?.id).toBe("3-winter");
    expect(kanji[1]?.id).toBe("3-summer");
  });

  it("subject=my でも自作テスト（kind=my）でなければ「その他」に直す", () => {
    const koukyou = { id: "koukyou", subject: "my", kind: "drill", title: "公共 問題と用語集", version: 1, items: [] } as Book;
    expect(normalizeBookSubject(koukyou).subject).toBe("other");
    const mine = { ...koukyou, kind: "my" } as Book;
    expect(normalizeBookSubject(mine).subject).toBe("my");
  });
});
