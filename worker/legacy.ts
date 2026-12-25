/**
 * 旧サイトからの移行（設計書 12.3 段階1）。
 *
 * 旧サイトの進捗は「問題文と答え」をキーに持っている。新サイトの item_id は
 * ブックと番号で決まるため、旧キー＝問題文と答えから計算した値で対応づける。
 * 照合できなかった行は一覧にして、人が確認できるようにする。
 *
 * ここは純粋関数だけ。D1 への書き込みは scripts/migrate-legacy.mjs が行う。
 */

/** 旧キーの計算（問題文と答えを正規化して連結した文字列のハッシュ入力） */
export function legacyKey(prompt: string, answer: string): string {
  const norm = (s: string) => s.normalize("NFKC").replace(/[\s\u3000]+/g, "").trim();
  return `${norm(prompt)}\u0001${norm(answer)}`;
}

export interface LegacyItem {
  prompt: string;
  answer: string;
  bookId?: string;
}

export interface NewItem {
  id: string;
  book_id: string;
  prompt: string;
  answer: string;
}

export interface LegacyRow {
  key: string;
  userId?: string;
  asked?: number;
  correct?: number;
  err?: number;
}

export interface MatchResult {
  matched: Array<{ row: LegacyRow; itemId: string }>;
  unmatched: LegacyRow[];
  /** 同じ旧キーに複数の新項目が当たった場合（自動で決めない） */
  ambiguous: Array<{ row: LegacyRow; itemIds: string[] }>;
}

/**
 * 旧キー → 新 item_id の対応表を作る。
 * bookId を指定した行は、そのブック内だけで照合する（同じ問題文が別の教材にあるとき）。
 * 同じキーが複数ある場合は ambiguous に回し、勝手に1つを選ばない。
 */
export function matchLegacy(rows: LegacyRow[], items: NewItem[]): MatchResult {
  const byKey = new Map<string, NewItem[]>();
  for (const it of items) {
    const k = legacyKey(it.prompt, it.answer);
    const list = byKey.get(k);
    if (list) list.push(it);
    else byKey.set(k, [it]);
  }

  const matched: MatchResult["matched"] = [];
  const unmatched: LegacyRow[] = [];
  const ambiguous: MatchResult["ambiguous"] = [];

  for (const row of rows) {
    const all = byKey.get(row.key) ?? [];
    // 旧サイトのブックが分かっている行は、そのブック内だけに絞る
    const bookId = (row as LegacyRow & { bookId?: string }).bookId;
    const candidates = bookId ? all.filter((it) => it.book_id === bookId) : all;
    if (candidates.length === 0) {
      unmatched.push(row);
    } else if (candidates.length === 1) {
      matched.push({ row, itemId: candidates[0].id });
    } else {
      ambiguous.push({ row, itemIds: candidates.map((c) => c.id) });
    }
  }
  return { matched, unmatched, ambiguous };
}

/** 集計（移行件数が旧記録と一致するかの確認用） */
export function summarizeMatch(r: MatchResult): {
  total: number;
  matched: number;
  unmatched: number;
  ambiguous: number;
  ok: boolean;
} {
  const total = r.matched.length + r.unmatched.length + r.ambiguous.length;
  return {
    total,
    matched: r.matched.length,
    unmatched: r.unmatched.length,
    ambiguous: r.ambiguous.length,
    // 照合できた行と「照合できなかった一覧を確認済み」が条件（12.3 段階1）
    ok: r.ambiguous.length === 0,
  };
}
