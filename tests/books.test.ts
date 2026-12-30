import { describe, expect, it } from "vitest";
import { booksNeedingFetch, mergeServerBooks } from "../src/lib/books";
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
