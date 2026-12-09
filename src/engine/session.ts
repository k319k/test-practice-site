import { applyAnswer, modeForItem, normalizeReading, pickWeighted, computeWeight } from "./scoring";
import { emptyState, Item, ItemState, QuestionMode } from "./types";

export interface Candidate {
  item: Item;
  state: ItemState;
}

interface RetryEntry {
  itemId: string;
  dueAt: number;
  times: number;
  /** 初回の解答で誤答したときの方式 */
  mode: QuestionMode;
}

export interface ServedProblem {
  item: Item;
  mode: QuestionMode;
  retry: boolean;
  index: number;
}

export interface AnswerOutcome {
  correct: boolean;
  /** 記録に反映した後の状態 */
  nextState: ItemState;
  /** 復習（再出題）の解答だった */
  retry: boolean;
  /** この解答で再出題を予定したか */
  retryScheduled: boolean;
}

/**
 * 1セット分の出題を司る。設計書 5.4:
 * 誤答は2〜4問後に再出題し、同一セット内で最大2回。
 * 残り問題数が足りなければセットを最大2問延長する。
 */
export class SetSession {
  readonly size: number;
  private candidates: Map<string, Candidate>;
  private order: string[] = [];
  private retries: RetryEntry[] = [];
  private served: ServedProblem[] = [];
  private servedIds = new Set<string>();
  private retryCount = new Map<string, number>();
  private extended = 0;
  private nowMs: number;
  private rng: () => number;
  private typedEnabled: boolean;
  private subject: string;
  private dir: "fwd" | "rev";
  private lastId: string | null = null;

  constructor(opts: {
    size: number;
    candidates: Candidate[];
    nowMs: number;
    typedEnabled?: boolean;
    subject?: string;
    dir?: "fwd" | "rev";
    rng?: () => number;
  }) {
    this.size = opts.size;
    this.candidates = new Map(opts.candidates.map((c) => [c.item.id, c]));
    this.nowMs = opts.nowMs;
    this.rng = opts.rng ?? Math.random;
    this.typedEnabled = opts.typedEnabled ?? true;
    this.subject = opts.subject ?? "";
    this.dir = opts.dir ?? "fwd";
  }

  /** 次に出す問題。もう無ければ null */
  next(): ServedProblem | null {
    const position = this.served.length + 1;

    // 予定時刻に達した再出題を優先
    const dueIdx = this.retries.findIndex((r) => r.dueAt <= position);
    if (dueIdx >= 0) {
      const r = this.retries.splice(dueIdx, 1)[0];
      const c = this.candidates.get(r.itemId);
      if (c) {
        const s: ServedProblem = { item: c.item, mode: r.mode, retry: true, index: position };
        this.served.push(s);
        this.lastId = c.item.id;
        return s;
      }
    }

    const initialServed = this.served.filter((s) => !s.retry).length;
    const canExtend = this.extended < 2;

    if (initialServed >= this.size) {
      // 初回枠は消化済み。再出題が残っていれば延長して出す
      if (dueIdx < 0 && this.retries.length > 0 && canExtend) {
        const r = this.retries.shift()!;
        const c = this.candidates.get(r.itemId);
        if (c) {
          this.extended += 1;
          const s: ServedProblem = { item: c.item, mode: r.mode, retry: true, index: position };
          this.served.push(s);
          this.lastId = c.item.id;
          return s;
        }
      }
      this.retries = [];
      return null;
    }

    const pool: Candidate[] = [];
    for (const c of this.candidates.values()) {
      if (!this.servedIds.has(c.item.id)) pool.push(c);
    }
    const pickPool = pool.length > 0 ? pool : [...this.candidates.values()];
    if (pickPool.length === 0) return null;

    const picked = pickWeighted(pickPool, this.modeFor(pickPool[0].state), this.nowMs, this.lastId, this.rng);
    if (!picked) return null;

    this.servedIds.add(picked.item.id);
    const mode = this.modeFor(picked.state);
    const s: ServedProblem = { item: picked.item, mode, retry: false, index: position };
    this.served.push(s);
    this.lastId = picked.item.id;
    return s;
  }

  /** 現在の問題に答える。state は呼び出し側が保持している最新を使う */
  answer(problem: ServedProblem, state: ItemState, correct: boolean, ms: number, partial = false, skipped = false): AnswerOutcome {
    const nextState = applyAnswer(
      { state, mode: problem.mode, correct, ms, isRetry: problem.retry, partial },
      this.nowMs,
    );

    let retryScheduled = false;
    // 設計書 5.4: 誤答は2〜4問後に再出題し、同一セット内で最大2回。
    // 初回だけでなく、再出題でまた誤答したときも次の再出題を予約する。
    // 5.8: 書き込み型の△（あやふや）は再出題1回まで、×は2回まで。
    // 5.4「飛ばす」は誤答として記録するが、再出題は行わない。
    if (!correct && !skipped) {
      const times = this.retryCount.get(problem.item.id) ?? 0;
      const maxRetries = partial ? 1 : 2;
      if (times < maxRetries) {
        this.retryCount.set(problem.item.id, times + 1);
        this.retries.push({
          itemId: problem.item.id,
          dueAt: problem.index + 2 + Math.floor(this.rng() * 3),
          times: times + 1,
          mode: problem.mode,
        });
        retryScheduled = true;
      }
    }
    // 復習で正解したら以降の再出題は取り消す
    if (problem.retry && correct) {
      this.retries = this.retries.filter((r) => r.itemId !== problem.item.id);
    }
    return { correct, nextState, retry: problem.retry, retryScheduled };
  }

  private modeFor(state: ItemState): QuestionMode {
    return modeForItem(this.subject, this.dir, state.level, this.typedEnabled);
  }

  snapshot() {
    return {
      servedIds: [...this.servedIds],
      retries: this.retries.map((r) => ({ ...r })),
      retryCount: Object.fromEntries(this.retryCount),
      extended: this.extended,
      servedIndex: this.served.length,
      lastId: this.lastId,
    };
  }

  restore(s: {
    servedIds: string[];
    retries: Array<{ itemId: string; dueAt: number; times: number; mode: QuestionMode }>;
    retryCount: Record<string, number>;
    extended: number;
    initialServed: number;
  }) {
    this.servedIds = new Set(s.servedIds);
    this.retries = s.retries.map((r) => ({ ...r }));
    this.retryCount = new Map(Object.entries(s.retryCount));
    this.extended = s.extended;
    // served は「何問目か」のカウンタとしてのみ使うので、ダミーで埋める
    this.served = Array.from({ length: s.initialServed }, (_, i) => ({
      item: { id: `__restored_${i}`, prompt: "", answer: "" },
      mode: "choice" as QuestionMode,
      retry: false,
      index: i + 1,
    }));
    this.lastId = s.servedIds.length > 0 ? s.servedIds[s.servedIds.length - 1] : null;
  }

  get servedCount(): number {
    return this.served.length;
  }

  get initialCount(): number {
    return this.served.filter((s) => !s.retry).length;
  }

  get pendingRetries(): number {
    return this.retries.length;
  }

  get progress(): { current: number; total: number } {
    const total = this.size + this.extended + this.pendingRetries;
    return { current: Math.min(this.served.length, total), total };
  }
}

/** 選択肢を作る。distractors から重みなしでシャッフルして5語選ぶ（設計書 6.2） */
export function buildChoices(
  item: Item,
  allAnswers: string[],
  rng: () => number = Math.random,
  count = 6,
): string[] {
  const answer = item.answer;
  const pool = (item.distractors && item.distractors.length > 0 ? item.distractors : allAnswers)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== answer);
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const p of pool) {
    const k = normalizeReading(p);
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(p);
    if (unique.length >= 64) break;
  }
  // Fisher-Yates
  for (let i = unique.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [unique[i], unique[j]] = [unique[j], unique[i]];
  }
  const n = Math.min(count - 1, unique.length);
  const picked = unique.slice(0, n);
  const out = [answer, ...picked];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function emptyCandidates(items: Item[]): Candidate[] {
  return items.map((item) => ({ item, state: emptyState() }));
}
