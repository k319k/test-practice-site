import { applyAnswer, modeForItem, normalizeReading, orientProblem, pickWeighted, computeWeight } from "./scoring";
import { emptyState, Item, ItemState, QuestionMode } from "./types";
import { genMath, mathChoices, newSeed, parseGen } from "./math";
import { DEFAULT_CHOICE_COUNT, resolveChoiceCount } from "../lib/choiceCount";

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
  /** 数学：誤答した問題の種。再出題では同じ種から同じ問題を作る（6.4） */
  seed?: number;
}

export interface ServedProblem {
  item: Item;
  /** 向きを反映した問い（設計書 6.1 / 6.3） */
  prompt: string;
  /** 向きを反映した正解 */
  answer: string;
  /** 選択肢の材料（向きに合わせた同種の答え） */
  answerPool: string[];
  /** 事前生成の候補（向きに合うときだけ入る） */
  distractors?: string[];
  mode: QuestionMode;
  retry: boolean;
  index: number;
  /** 数学：この問題の乱数の種（解答の記録に含めて送る。6.4） */
  seed?: number;
  /** 数学の選択式で正誤判定・正解表示に使う答え（answer は "x = 3" のようなラベル付き） */
  choiceAnswer?: string;
  /** 数学：正解を含む選択肢（種から並びも決まる） */
  choices?: string[];
  /** 数学：数値入力の判定に使う値（式を答える型は NaN） */
  value?: number;
  /** 数学：式を答える型か（選択肢のみ） */
  mathKind?: "num" | "expr";
  /** 数学：型の名前（「一次方程式」など。出題画面の見出し） */
  label?: string;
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
  /** 無限モード：決めた問数で終わらせず、終了するまで出し続ける */
  readonly endless: boolean;
  private candidates: Map<string, Candidate>;
  private allItems: Item[];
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
  private hand = false;
  private lastId: string | null = null;
  /** 中断時に表示していた問題。復元後はこれをそのまま1問目に出す（4.2 / V11） */
  private restoredCurrent: ServedProblem | null = null;
  /** 直近に出した問題（中断時に表示していた問題を保存するため） */
  private lastServed: ServedProblem | null = null;

  constructor(opts: {
    size: number;
    candidates: Candidate[];
    nowMs: number;
    typedEnabled?: boolean;
    subject?: string;
    dir?: "fwd" | "rev";
    rng?: () => number;
    /** 自作テスト：手書きで答えて自己採点する（6.5） */
    hand?: boolean;
    /** 無限モード：決めた問数で終わらせない */
    endless?: boolean;
  }) {
    this.hand = opts.hand ?? false;
    this.size = opts.size;
    this.endless = opts.endless ?? false;
    this.candidates = new Map(opts.candidates.map((c) => [c.item.id, c]));
    this.allItems = opts.candidates.map((c) => c.item);
    this.nowMs = opts.nowMs;
    this.rng = opts.rng ?? Math.random;
    this.typedEnabled = opts.typedEnabled ?? true;
    this.subject = opts.subject ?? "";
    this.dir = opts.dir ?? "fwd";
  }

  /** 次に出す問題。もう無ければ null */
  next(): ServedProblem | null {
    const position = this.served.length + 1;

    // 中断時に表示していた問題を、そのまま続きとして出す（4.2 / V11）
    if (this.restoredCurrent) {
      const s = { ...this.restoredCurrent, index: position };
      this.restoredCurrent = null;
      this.served.push(s);
      this.lastId = s.item.id;
      this.lastServed = s;
      return s;
    }

    // 予定時刻に達した再出題を優先
    const dueIdx = this.retries.findIndex((r) => r.dueAt <= position);
    if (dueIdx >= 0) {
      const r = this.retries.splice(dueIdx, 1)[0];
      const c = this.candidates.get(r.itemId);
      if (c) {
        const s = this.serve(c.item, r.mode, true, position, r.seed);
        this.served.push(s);
        this.lastId = c.item.id;
        this.lastServed = s;
        return s;
      }
    }

    const initialServed = this.served.filter((s) => !s.retry).length;
    const canExtend = this.extended < 2;

    if (!this.endless && initialServed >= this.size) {
      // 初回枠は消化済み。再出題が残っていれば延長して出す
      if (dueIdx < 0 && this.retries.length > 0 && canExtend) {
        const r = this.retries.shift()!;
        const c = this.candidates.get(r.itemId);
        if (c) {
          this.extended += 1;
          const s = this.serve(c.item, r.mode, true, position, r.seed);
          this.served.push(s);
          this.lastId = c.item.id;
          this.lastServed = s;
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
    const s = this.serve(picked.item, mode, false, position);
    this.served.push(s);
    this.lastId = picked.item.id;
    this.lastServed = s;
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
          seed: problem.seed,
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

  /**
   * 設計書 6.1 / 6.3: 向きを反映した1問を作る。
   * 数学（6.4）は gen から作り、seed が渡されれば（再出題・中断復帰）同じ問題を再現する。
   */
  private serve(item: Item, mode: QuestionMode, retry: boolean, index: number, seed?: number): ServedProblem {
    if (item.gen) {
      const tpl = parseGen(item.gen);
      if (tpl) {
        const sd = seed ?? newSeed(this.rng);
        const g = genMath(tpl, sd);
        // 式を答える型（因数分解など）は選択肢のみ（6.4）
        const m: QuestionMode = g.kind === "expr" ? "choice" : mode;
        return {
          item,
          prompt: g.prompt,
          answer: g.answer,
          answerPool: [],
          mode: m,
          retry,
          index,
          seed: sd,
          choices: m === "choice" ? mathChoices(g, sd) : undefined,
          choiceAnswer: g.kind === "expr" ? g.answer : g.answerText,
          value: g.value,
          mathKind: g.kind,
          label: g.name,
        };
      }
    }
    const o = orientProblem(item, this.subject, this.dir, this.allItems);
    // 明示的な選択肢がある問題は、学校のテストと同じ選択肢を出すため常に選択式にする
    const effectiveMode: QuestionMode = o.choices && o.choices.length > 0 ? "choice" : mode;
    return {
      item,
      prompt: o.prompt,
      answer: o.answer,
      answerPool: o.answerPool,
      distractors: o.distractors,
      choices: o.choices,
      mode: effectiveMode,
      retry,
      index,
    };
  }

  private modeFor(state: ItemState): QuestionMode {
    if (this.subject === "my") {
      // 6.5: 自作テストは手書き(自己採点)にもできる。項目が少ないと選択肢が作れないので入力式にする
      if (this.hand) return "writing";
      if (this.allItems.length < 4) return "typed";
    }
    return modeForItem(this.subject, this.dir, state.level, this.typedEnabled);
  }

  snapshot() {
    return {
      servedIds: [...this.servedIds],
      retries: this.retries.map((r) => ({ ...r })),
      retryCount: Object.fromEntries(this.retryCount),
      extended: this.extended,
      servedIndex: this.served.length,
      servedRetries: this.served.map((s) => s.retry),
      lastId: this.lastId,
      current: this.lastServed
        ? { itemId: this.lastServed.item.id, mode: this.lastServed.mode, retry: this.lastServed.retry, seed: this.lastServed.seed }
        : null,
    };
  }

  restore(s: {
    servedIds: string[];
    retries: Array<{ itemId: string; dueAt: number; times: number; mode: QuestionMode; seed?: number }>;
    retryCount: Record<string, number>;
    extended: number;
    initialServed: number;
    servedRetries?: boolean[];
    current?: { itemId: string; mode: QuestionMode; retry: boolean; seed?: number } | null;
  }) {
    this.servedIds = new Set(s.servedIds);
    this.retries = s.retries.map((r) => ({ ...r }));
    this.retryCount = new Map(Object.entries(s.retryCount));
    this.extended = s.extended;
    // served は「何問目か」のカウンタとしてのみ使うので、ダミーで埋める。
    // 再出題の回も1問として数えるため、各位置が再出題かどうかを引き継ぐ。
    const history = Array.isArray(s.servedRetries)
      ? s.servedRetries.slice(0, s.initialServed)
      : Array.from({ length: s.initialServed }, () => false);
    this.served = history.map((retry, i) => ({
      item: { id: `__restored_${i}`, prompt: "", answer: "" },
      prompt: "",
      answer: "",
      answerPool: [],
      mode: "choice" as QuestionMode,
      retry,
      index: i + 1,
    }));
    this.lastId = s.servedIds.length > 0 ? s.servedIds[s.servedIds.length - 1] : null;

    // 中断時に表示していた問題を復元する。再出題の予定に無ければ、そのまま出す
    if (s.current) {
      const c = this.candidates.get(s.current.itemId);
      if (c) {
        this.restoredCurrent = this.serve(c.item, s.current.mode, s.current.retry, this.served.length + 1, s.current.seed);
        this.lastId = c.item.id;
      }
    }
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
    if (this.endless) return { current: this.served.length, total: this.served.length + 1 };
    const total = this.size + this.extended + this.pendingRetries;
    return { current: Math.min(this.served.length, total), total };
  }
}

function shuffleInPlace<T>(list: T[], rng: () => number): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** 選択肢を作る。distractors から重みなしでシャッフルして count-1 語選ぶ（設計書 6.2） */
export function buildChoices(
  item: Item,
  allAnswers: string[],
  rng: () => number = Math.random,
  count = DEFAULT_CHOICE_COUNT,
): string[] {
  const target = resolveChoiceCount(count);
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
  shuffleInPlace(unique, rng);
  const n = Math.min(target - 1, unique.length);
  const picked = unique.slice(0, n);
  return shuffleInPlace([answer, ...picked], rng);
}

/**
 * 出題する問題の選択肢を作る。
 * 明示的な選択肢（CSVの4択など）がある場合はそれを基準にし、設定した数に足りなければ
 * 候補から補い、多ければ答えを残して絞る。設定した数ちょうどのときは並び順を保つ。
 */
export function buildProblemChoices(
  item: Pick<Item, "answer" | "choices" | "distractors">,
  answerPool: string[],
  rng: () => number = Math.random,
  count = DEFAULT_CHOICE_COUNT,
): string[] {
  const target = resolveChoiceCount(count);
  const answer = item.answer;
  const explicit = (item.choices ?? []).map((s) => s.trim()).filter((s) => s.length > 0);
  if (explicit.length === 0 || !explicit.includes(answer)) {
    return buildChoices({ id: "", prompt: "", answer, distractors: item.distractors }, answerPool, rng, target);
  }
  const seen = new Set<string>([normalizeReading(answer)]);
  for (const c of explicit) seen.add(normalizeReading(c));

  if (explicit.length === target) return explicit;

  if (explicit.length > target) {
    const others = explicit.filter((c) => c !== answer);
    const keep = new Set([answer, ...others.slice(0, target - 1)]);
    return explicit.filter((c) => keep.has(c));
  }

  // 足りない分を候補から補う
  const pool = (item.distractors && item.distractors.length > 0 ? item.distractors : answerPool)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const extra: string[] = [];
  for (const p of pool) {
    const k = normalizeReading(p);
    if (seen.has(k)) continue;
    seen.add(k);
    extra.push(p);
    if (extra.length >= 64) break;
  }
  shuffleInPlace(extra, rng);
  const padded = [...explicit, ...extra.slice(0, target - explicit.length)];
  // 候補が足りず増やせないときは、明示的な選択肢をそのまま出す
  if (padded.length === explicit.length) return explicit;
  return shuffleInPlace(padded, rng);
}

export function emptyCandidates(items: Item[]): Candidate[] {
  return items.map((item) => ({ item, state: emptyState() }));
}
