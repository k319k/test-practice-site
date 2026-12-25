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
