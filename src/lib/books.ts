import { Book } from "./types";

let cache: Book[] | null = null;

export async function loadBooks(): Promise<Book[]> {
  if (cache) return cache;
  const [kanji, english, math] = await Promise.all([
    fetch("/data/kanji.json").then((r) => {
      if (!r.ok) throw new Error("kanji.json を読み込めませんでした");
      return r.json() as Promise<Book[]>;
    }),
    fetch("/data/english.json").then((r) => (r.ok ? (r.json() as Promise<Book[]>) : [])),
    // 数学は式のひな形（gen）から毎回問題を作る。教材データは静的に同梱する（著作物ではない）
    fetch("/data/math.json").then((r) => (r.ok ? (r.json() as Promise<Book[]>) : [])).catch(() => [] as Book[]),
  ]);
  cache = [...kanji, ...english, ...math];
  return cache;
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
