import { Book, Direction, Mode, ProgressEntry } from "./types";
import { emptyState } from "../engine/types";

const MODE_MS = { choice: 2500, typed: 5000, writing: 0 } as const;

/**
 * 設計書 5.7: 連打対策と時間の上限。
 * 1.2秒未満は無効、0〜60秒にclamp。無効なら null。
 */
export function sanitizeAnswerTime(mode: Mode, startedAt: number, now = Date.now()): { ms: number; valid: boolean } {
  const raw = now - startedAt;
  const ms = Math.min(60_000, Math.max(0, raw));
  return { ms, valid: ms >= 1200 };
}

/** 出題方式ごとの表示用の目安時間 */
export const modeMs = (mode: Mode) => MODE_MS[mode];

export function toEngineState(p: ProgressEntry | undefined, itemId: string): ReturnType<typeof emptyState> {
  const base = emptyState();
  if (!p) return base;
  return { ...base, ...p };
}

export function emptyProgress(): ProgressEntry {
  return {
    asked: 0,
    correct: 0,
    err: 0,
    lastAsked: null,
    lastWrong: null,
    lastOkDay: null,
    okDays: 0,
    msEma: null,
    streak: 0,
    level: 0,
    errSeed: null,
  };
}

export function dirLabel(subject: string, dir: Direction): string {
  if (subject === "english") return dir === "rev" ? "日 → 英" : "英 → 日";
  if (subject === "kanji") return dir === "rev" ? "書き → 読み" : "読み → 書き";
  return "問題 → 答え";
}

export function defaultMode(book: Book, typedEnabled: boolean): Mode {
  if (book.subject === "kanji") return "writing";
  return typedEnabled ? "choice" : "choice";
}

export function safeJSON<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
