import { Book } from "./types";
import kanjiBooks from "../../public/data/kanji.json";
import englishBooks from "../../public/data/english.json";
import mathBooks from "../../public/data/math.json";

const bundledBooks = [
  ...(kanjiBooks as Book[]),
  ...(englishBooks as Book[]),
  ...(mathBooks as Book[]),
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
  my: "自作",
};

export const subjectLabel = (s: string) => SUBJECT_LABEL[s] ?? s;

export function bookShortTitle(book: Book): string {
  return book.title.replace(/^漢字テスト\s*/, "").replace(/^英単語\s*/, "");
}

export function bookCount(book: Book): number {
  return book.items.length;
}
