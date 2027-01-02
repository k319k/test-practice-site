import { Book, BookItem } from "./types";

/**
 * 自作テスト（設計書 6.5）。
 * ログイン中はサーバ（books kind='my'）に保存し、公開範囲（自分・クラス・学年）を選べる。
 * ゲストはこの端末（localStorage）にだけ保存する。共有テストはゲストには見せない。
 * 記録（進捗）は端末内のみで、サーバへは送らない・ランキングや集計・研究用データには入れない（4.5）。
 */
const KEY = "tps:my:v1";

export type MyScope = "self" | "class" | "grade";

export const SCOPE_LABEL: Record<MyScope, string> = {
  self: "自分のみ",
  class: "クラスに公開",
  grade: "学年に公開",
};

export interface MyTest {
  id: string;
  /** 作った利用者（未ログインは "guest"）。共有されたテストは "shared"（利用者IDは持たない） */
  owner: string;
  title: string;
  /** 任意の目印（未設定は空文字。一覧では名前の先頭文字を表示する） */
  emoji: string;
  /** 手書きで答えて自己採点する */
  hand: boolean;
  items: BookItem[];
  createdAt: number;
  /** 公開範囲（設計書 6.5）。ゲストの端末内テストは常に self */
  scope: MyScope;
  /** 作成者の表示名（ニックネーム。本名は出さない） */
  author?: string;
  /** 自分のテストか（共有されたテストは false） */
  mine?: boolean;
  /** サーバに保存されているテストか */
  server?: boolean;
  updatedAt?: number;
}

/** 教育・学習系の絵文字パレット（28種） */
export const EMOJI_PALETTE = [
  "📚", "📖", "✏️", "📝", "🧮", "📐", "📏", "🔬", "🧪", "🔭",
  "🌍", "🗺️", "🎓", "🏫", "💡", "🧠", "🔤", "🔢", "➕", "➗",
  "🎨", "🎵", "⚽", "⏰", "🏆", "⭐", "🌱", "🦉",
];

export const MAX_ITEMS = 500;
export const MAX_TESTS = 30;

const isScope = (v: unknown): v is MyScope => v === "self" || v === "class" || v === "grade";

export function normalizeLocalTest(t: Partial<MyTest>): MyTest | null {
  if (!t || typeof t.id !== "string" || !Array.isArray(t.items)) return null;
  return {
    id: t.id,
    owner: typeof t.owner === "string" ? t.owner : "guest",
    title: typeof t.title === "string" ? t.title : "",
    emoji: typeof t.emoji === "string" ? t.emoji : "📝",
    hand: t.hand === true,
    items: t.items,
    createdAt: typeof t.createdAt === "number" ? t.createdAt : 0,
    scope: isScope(t.scope) ? t.scope : "self",
    ...(typeof t.author === "string" ? { author: t.author } : {}),
    mine: true,
    server: false,
  };
}

export function loadMyTests(): MyTest[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as Partial<MyTest>[];
    if (!Array.isArray(list)) return [];
    return list.map(normalizeLocalTest).filter((t): t is MyTest => t !== null);
  } catch {
    return [];
  }
}

export function saveMyTests(list: MyTest[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* 保存できない環境では、この画面を開いている間だけ有効 */
  }
}

export function toBook(t: MyTest): Book & { emoji: string; hand: boolean } {
  const note = t.server
    ? t.mine === false
      ? `自作（${t.author ?? "名無し"}）`
      : `自作（${SCOPE_LABEL[t.scope]}）`
    : "自作（この端末のみ）";
  return {
    id: t.id,
    subject: "my",
    kind: "my",
    title: t.title,
    version: 1,
    note,
    items: t.items,
    emoji: t.emoji,
    hand: t.hand,
  };
}

/** 先頭の1文字（書記素）。絵文字でなければ null */
export function firstEmoji(input: string): string | null {
  const s = input.trim();
  if (s === "") return null;
  let first = s;
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) {
    for (const g of new Seg("ja", { granularity: "grapheme" }).segment(s)) {
      first = g.segment;
      break;
    }
  } else {
    first = [...s][0];
  }
  // 入力が複数文字なら「任意の1絵文字」ではない
  if (first !== s) return null;
  return /\p{Extended_Pictographic}/u.test(first) ? first : null;
}

/** 絵文字の違いだけ（異体字セレクタ）を無視して比べる */
export const emojiKey = (e: string) => e.replace(/️/g, "");

export function emojiUsedBy(list: MyTest[], emoji: string, exceptId?: string): MyTest | undefined {
  const k = emojiKey(emoji);
  return list.find((t) => t.id !== exceptId && emojiKey(t.emoji) === k);
}

export interface ParsedMy {
  items: BookItem[];
  errors: Array<{ line: number; msg: string }>;
}

function splitLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/** 「問題／答え／単元／固定ID（任意）」をCSVまたは表の貼り付けから読む（6.5） */
export function parseMyText(text: string): ParsedMy {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  const errors: ParsedMy["errors"] = [];
  const items: BookItem[] = [];
  if (lines.length === 0) return { items, errors: [{ line: 0, msg: "データがありません" }] };
  const delim = lines[0].includes("\t") ? "\t" : ",";
  let start = 0;
  if (/^(問題|question)$/i.test(splitLine(lines[0], delim)[0] ?? "")) start = 1;
  const seen = new Set<string>();
  for (let i = start; i < lines.length; i++) {
    const c = splitLine(lines[i], delim);
    if (c.length < 2 || !c[0] || !c[1]) {
      errors.push({ line: i + 1, msg: "「問題」と「答え」の2列が必要です" });
      continue;
    }
    if (c[0].length > 200 || c[1].length > 200) {
      errors.push({ line: i + 1, msg: "長すぎます（200文字まで）" });
      continue;
    }
    const key = c[3] ? `id:${c[3].toLowerCase()}` : `${c[0]}|${c[1]}`;
    if (seen.has(key)) {
      errors.push({ line: i + 1, msg: "同じ問題が重複しています" });
      continue;
    }
    seen.add(key);
    if (items.length >= MAX_ITEMS) {
      errors.push({ line: 0, msg: `${MAX_ITEMS}問を超える分は取り込みません` });
      break;
    }
    items.push({ no: items.length + 1, prompt: c[0], answer: c[1], ...(c[2] ? { example: c[2] } : {}) });
  }
  return { items, errors };
}

export type SaveCheck = { ok: true } | { ok: false; message: string };

/** 保存前の検査。絵文字の重複はここでも必ず弾く（画面で無効にしていても、保存時に再確認する） */
export function checkMyTest(list: MyTest[], draft: { id?: string; title: string; emoji: string; itemCount: number }): SaveCheck {
  if (draft.title.trim() === "") return { ok: false, message: "テストの名前を入力してください" };
  if ([...draft.title].length > 30) return { ok: false, message: "名前は30文字までです" };
  if (!draft.id && list.length >= MAX_TESTS) return { ok: false, message: `自作テストは${MAX_TESTS}件までです` };
  if (draft.itemCount < 1) return { ok: false, message: "問題が1問も読み取れていません" };
  // 絵文字は任意。入力されたときだけ1文字の絵文字か確認する（未入力はそのまま保存）
  if (draft.emoji.trim() !== "") {
    const emoji = firstEmoji(draft.emoji);
    if (!emoji) return { ok: false, message: "識別用に何か入れるなら、絵文字を1つだけにしてください" };
    const used = emojiUsedBy(list, emoji, draft.id);
    if (used) return { ok: false, message: `${emoji} は「${used.title}」で使っています。別の絵文字を選んでください` };
  }
  return { ok: true };
}
