import { Book } from "./types";
import kanjiBooks from "../../public/data/kanji.json";
import englishBooks from "../../public/data/english.json";
import mathBooks from "../../public/data/math.json";

// 同梱教材の表示順。サーバーの ORDER BY subject, title（コードポイント順）とそろえる。
// これがないと漢字の先頭が同梱 JSON の並び（①）になり、最初に開く教材が①になってしまう。
const byTitle = (a: Book, b: Book) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0);
const bundledBooks = [
  ...(kanjiBooks as Book[]).sort(byTitle),
  ...(englishBooks as Book[]).sort(byTitle),
  ...(mathBooks as Book[]).sort(byTitle),
];

export async function loadBooks(): Promise<Book[]> {
  return bundledBooks;
}

/** サーバーの教材一覧と同梱版を比べ、サーバーから取り直すべき教材 ID を返す。 */
export function booksNeedingFetch(local: Book[], meta: Array<{ id: string; version: number }>): string[] {
  const byId = new Map(local.map((b) => [b.id, b]));
  return meta
    .filter((m) => {
      const bundled = byId.get(m.id);
      return !bundled || Number(bundled.version) !== Number(m.version);
    })
    .map((m) => m.id);
}

/** サーバーから取得した教材（更新版・追加分）で、同梱版を置き換える。 */
export function mergeServerBooks(local: Book[], fetched: Book[]): Book[] {
  const byId = new Map(fetched.map((b) => [b.id, b]));
  const localIds = new Set(local.map((b) => b.id));
  return [
    ...fetched.filter((b) => !localIds.has(b.id)),
    ...local.map((b) => byId.get(b.id) ?? b),
  ];
}

const SUBJECT_LABEL: Record<string, string> = {
  kanji: "漢字",
  english: "英単語",
  math: "数学",
  other: "その他",
  my: "自作",
};

export const subjectLabel = (s: string) => SUBJECT_LABEL[s] ?? s;

export function bookShortTitle(book: Book): string {
  return book.title.replace(/^漢字テスト\s*/, "").replace(/^英単語\s*/, "");
}

/** 学校教材が subject="my" で保存されていても自作テスト扱いにしない */
export function normalizeBookSubject(book: Book): Book {
  return book.kind !== "my" && book.subject === "my" ? { ...book, subject: "other" } : book;
}

export function bookCount(book: Book): number {
  return book.items.length;
}
