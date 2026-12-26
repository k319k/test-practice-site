/** 選択肢の数の設定。教材ごとに保存し、4択・6択から選べる。 */
export const DEFAULT_CHOICE_COUNT = 6;
export const CHOICE_COUNT_OPTIONS = [4, 6] as const;
export const CHOICE_COUNT_MIN = 2;
export const CHOICE_COUNT_MAX = 16;

/** 保存された選択肢の数として有効なら整数を返す。未設定・不正なら undefined */
export function parseChoiceCount(value: unknown): number | undefined {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : NaN;
  if (!Number.isInteger(n) || n < CHOICE_COUNT_MIN || n > CHOICE_COUNT_MAX) return undefined;
  return n;
}

/** 優先順に候補を見て、最初の有効な設定を返す。無ければ既定値 */
export function resolveChoiceCount(...values: unknown[]): number {
  for (const value of values) {
    const n = parseChoiceCount(value);
    if (n !== undefined) return n;
  }
  return DEFAULT_CHOICE_COUNT;
}

/**
 * 教材の設定。未設定のときは、明示的な選択肢がすべて同じ数ならその数に合わせる
 * （4択CSVだけの教材は4択）。それ以外は自作テストの少ない項目は4択、通常は6択。
 */
export function bookChoiceCount(book: {
  choiceCount?: number;
  subject?: string;
  items?: ArrayLike<{ choices?: string[] }>;
}): number {
  const explicit = parseChoiceCount(book.choiceCount);
  if (explicit !== undefined) return explicit;
  const lengths = new Set<number>();
  const items = book.items;
  if (items) {
    for (let i = 0; i < items.length; i++) {
      const choices = items[i]?.choices;
      if (choices && choices.length > 0) lengths.add(choices.length);
    }
  }
  if (lengths.size === 1) {
    const only = [...lengths][0];
    const parsed = parseChoiceCount(only);
    if (parsed !== undefined) return parsed;
  }
  if (book.subject === "my" && (items?.length ?? 0) < 6) return 4;
  return DEFAULT_CHOICE_COUNT;
}
