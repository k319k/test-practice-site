import { AppData, AnswerEvent, DailyLog, ProgressEntry, ServerDaily, StoredSession, StudySettings } from "./types";

const KEY = "tps:v1";

/** 学習の初期設定。読み上げ・マイクは初期はオフ（勝手に音を出さない） */
export const DEFAULT_SETTINGS: StudySettings = {
  typedEnabled: true,
  sound: true,
  dir: "fwd",
  timerWorkMin: 25,
  timerBreakMin: 5,
  timerLongBreakMin: 20,
  timerBySubject: {},
  showCanvas: true,
  autoSpeak: false,
  speakButton: false,
  keyboardSpeak: false,
  rateIndex: 2,
  dictation: false,
  scale: 1,
  qSize: 2,
  aSize: 2,
  cSize: 2,
  canvasPosition: "auto",
};

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const clampNum = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/**
 * 端末内データ・バックアップから読み込んだ設定を検証して整える。
 * 壊れた値（null・文字列・範囲外）で画面が落ちないように、項目ごとに型と範囲を確認する。
 */
export function sanitizeSettings(raw: unknown): StudySettings {
  const src = isPlainObject(raw) ? raw : {};
  const d = DEFAULT_SETTINGS;
  const bool = (key: keyof StudySettings) => (typeof src[key] === "boolean" ? (src[key] as boolean) : (d[key] as boolean));
  const timerBySubject: StudySettings["timerBySubject"] = {};
  if (isPlainObject(src.timerBySubject)) {
    for (const subject of ["kanji", "english", "math", "my"] as const) {
      const t = src.timerBySubject[subject];
      if (!isPlainObject(t)) continue;
      timerBySubject[subject] = {
        workMin: Math.round(clampNum(t.workMin, 1, 120, d.timerWorkMin)),
        breakMin: Math.round(clampNum(t.breakMin, 1, 30, d.timerBreakMin)),
        longBreakMin: Math.round(clampNum(t.longBreakMin, 1, 60, d.timerLongBreakMin)),
      };
    }
  }
  return {
    typedEnabled: bool("typedEnabled"),
    sound: bool("sound"),
    dir: src.dir === "rev" ? "rev" : "fwd",
    timerWorkMin: Math.round(clampNum(src.timerWorkMin, 1, 120, d.timerWorkMin)),
    timerBreakMin: Math.round(clampNum(src.timerBreakMin, 1, 30, d.timerBreakMin)),
    timerLongBreakMin: Math.round(clampNum(src.timerLongBreakMin, 1, 60, d.timerLongBreakMin)),
    timerBySubject,
    showCanvas: bool("showCanvas"),
    autoSpeak: bool("autoSpeak"),
    speakButton: bool("speakButton"),
    keyboardSpeak: bool("keyboardSpeak"),
    rateIndex: Math.round(clampNum(src.rateIndex, 0, 2, d.rateIndex)),
    dictation: bool("dictation"),
    scale: clampNum(src.scale, 0.6, 1.4, d.scale),
    qSize: Math.round(clampNum(src.qSize, 0, 4, d.qSize)),
    aSize: Math.round(clampNum(src.aSize, 0, 4, d.aSize)),
    cSize: Math.round(clampNum(src.cSize, 0, 4, d.cSize)),
    canvasPosition:
      src.canvasPosition === "overlay" || src.canvasPosition === "left" || src.canvasPosition === "right" || src.canvasPosition === "auto"
        ? src.canvasPosition
        : d.canvasPosition,
  };
}

/** 要復習の星。真偽値だけ残す */
export function sanitizeStars(raw: unknown): Record<string, boolean> {
  if (!isPlainObject(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw)) if (typeof v === "boolean") out[k] = v;
  return out;
}

/** 進捗。項目ごとに型を確認し、壊れた項目は捨てる */
export function sanitizeProgress(raw: unknown): Record<string, ProgressEntry> {
  if (!isPlainObject(raw)) return {};
  const out: Record<string, ProgressEntry> = {};
  const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  for (const [k, v] of Object.entries(raw)) {
    if (!isPlainObject(v)) continue;
    out[k] = {
      asked: Math.max(0, num(v.asked)),
      correct: Math.max(0, num(v.correct)),
      err: Math.max(0, num(v.err)),
      lastAsked: numOrNull(v.lastAsked),
      lastWrong: numOrNull(v.lastWrong),
      lastOkDay: typeof v.lastOkDay === "string" ? v.lastOkDay : null,
      okDays: Math.max(0, num(v.okDays)),
      msEma: numOrNull(v.msEma),
      streak: Math.max(0, num(v.streak)),
      level: Math.min(3, Math.max(0, Math.round(num(v.level)))) as ProgressEntry["level"],
      errSeed: numOrNull(v.errSeed),
    };
  }
  return out;
}

const emptyData = (): AppData => ({
  guestId: crypto.randomUUID(),
  userId: null,
  user: null,
  progress: {},
  daily: {},
  queue: [],
  activeSession: null,
  settings: { ...DEFAULT_SETTINGS },
  stars: {},
  lastBookId: null,
  deadlinePlans: {},
});

export function loadData(): AppData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyData();
    const parsed = JSON.parse(raw) as Partial<AppData> & { presets?: unknown };
    delete parsed.presets;
    return {
      ...emptyData(),
      ...parsed,
      progress: sanitizeProgress(parsed.progress),
      settings: sanitizeSettings(parsed.settings),
      deadlinePlans: (isPlainObject(parsed.deadlinePlans) ? parsed.deadlinePlans : {}) as AppData["deadlinePlans"],
      stars: sanitizeStars(parsed.stars),
    };
  } catch {
    return emptyData();
  }
}

let saveTimer: number | undefined;
let pending: AppData | null = null;

export function saveData(data: AppData, immediate = false) {
  pending = data;
  if (immediate) {
    localStorage.setItem(KEY, JSON.stringify(data));
    return;
  }
  if (saveTimer !== undefined) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = undefined;
    if (pending) localStorage.setItem(KEY, JSON.stringify(pending));
  }, 250);
}

export function clearLocalData(): AppData {
  localStorage.removeItem(KEY);
  return emptyData();
}

/**
 * 設計書 8.5: 起動時に、取得した user_id が端末内の前回の user_id と異なる場合、
 * 前の利用者の端末内データ（未送信キュー・進行中のセット・成績の写し）を
 * 送信せずに消す。別の人が同じ端末を使ったときに、他人の記録として送らないため。
 * 戻り値は「消したか」。
 */
export function adoptUser(data: AppData, userId: string): boolean {
  if (data.userId === userId) return false;
  const hadData = data.queue.length > 0 || data.activeSession !== null || Object.keys(data.progress).length > 0;
  data.userId = userId;
  data.queue = [];
  data.activeSession = null;
  data.progress = {};
  data.daily = {};
  data.stars = {};
  data.deadlinePlans = {};
  return hadData;
}

export const todayKey = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);

export function bumpDaily(data: AppData, ev: AnswerEvent): DailyLog {
  const key = todayKey(ev.clientAt);
  const d: DailyLog = data.daily[key] ?? {
    cntSelf: 0,
    cntChoice: 0,
    cntTyped: 0,
    cntRanked: 0,
    discarded: 0,
    sumMs: 0,
    studySec: 0,
  };
  // 書き込み型は時間を評価に使わないので、連打判定の対象外（設計書 5.8）
  if (ev.ms < 1200 && ev.mode !== "writing") {
    d.discarded += 1;
  } else {
    if (ev.mode === "writing") d.cntSelf += 1;
    else if (ev.mode === "typed") d.cntTyped += 1;
    else d.cntChoice += 1;
    if (ev.correct && !ev.retry) d.cntRanked += 1;
    d.sumMs += Math.min(ev.ms, 60_000);
    d.studySec += Math.min(ev.ms, 60_000) / 1000;
  }
  data.daily[key] = d;
  return d;
}

export function streakDays(data: AppData): number {
  let n = 0;
  const cursor = new Date();
  // 週1日の休みを許容（設計書 4.2）: 直近2日空いても1日休みとして数える
  let gapAllowed = 1;
  for (let i = 0; i < 400; i++) {
    const key = todayKey(cursor.getTime());
    const d = data.daily[key];
    const active = d && (d.cntSelf + d.cntChoice + d.cntTyped) > 0;
    if (active) {
      n++;
      gapAllowed = 1;
    } else if (i > 0) {
      if (gapAllowed > 0) {
        gapAllowed--;
      } else {
        break;
      }
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return n;
}

export function periodCount(data: AppData, days: number): { count: number; days: number } {
  let count = 0;
  let activeDays = 0;
  const cursor = new Date();
  for (let i = 0; i < days; i++) {
    const d = data.daily[todayKey(cursor.getTime())];
    if (d) {
      const c = d.cntSelf + d.cntChoice + d.cntTyped;
      if (c > 0) activeDays++;
      count += c;
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return { count, days: activeDays };
}

export const progressKey = (bookId: string, itemId: string, dir: string) => `${bookId}|${itemId}|${dir}`;

export function getProgress(data: AppData, bookId: string, itemId: string, dir: string): ProgressEntry | undefined {
  return data.progress[progressKey(bookId, itemId, dir)];
}

export function setProgress(data: AppData, bookId: string, itemId: string, dir: string, p: ProgressEntry) {
  data.progress[progressKey(bookId, itemId, dir)] = p;
}

export function enqueue(data: AppData, ev: AnswerEvent) {
  data.queue.push(ev);
  if (data.queue.length > 3000) data.queue.splice(0, data.queue.length - 3000);
}

/**
 * サーバの日次記録（8.2 daily_log）と端末の記録を合わせる。
 * 端末側は未送信ぶんも含むので、項目ごとに大きい方を採る（二重計上しない）。
 */
export function mergeServerDaily(data: AppData, rows: ServerDaily[]) {
  for (const r of rows) {
    const cur: DailyLog = data.daily[r.date] ?? {
      cntSelf: 0,
      cntChoice: 0,
      cntTyped: 0,
      cntRanked: 0,
      discarded: 0,
      sumMs: 0,
      studySec: 0,
    };
    data.daily[r.date] = {
      cntSelf: Math.max(cur.cntSelf, Number(r.cntSelf) || 0),
      cntChoice: Math.max(cur.cntChoice, Number(r.cntChoice) || 0),
      cntTyped: Math.max(cur.cntTyped, Number(r.cntTyped) || 0),
      cntRanked: Math.max(cur.cntRanked, Number(r.cntRanked) || 0),
      discarded: Math.max(cur.discarded, Number(r.discarded) || 0),
      sumMs: Math.max(cur.sumMs, Number(r.sumMs) || 0),
      studySec: Math.max(cur.studySec, Number(r.studySec) || 0),
    };
  }
}

export function countWeak(data: AppData, bookId: string, itemIds: string[], dir: string): number {
  let n = 0;
  for (const id of itemIds) {
    const p = getProgress(data, bookId, id, dir);
    if (p && p.err > 0) n++;
  }
  return n;
}

export function saveSession(data: AppData, s: StoredSession | null) {
  data.activeSession = s ? { ...s, savedAt: Date.now() } : null;
}

export function dropStaleSession(data: AppData): boolean {
  if (!data.activeSession) return false;
  if (Date.now() - data.activeSession.savedAt > 86_400_000) {
    data.activeSession = null;
    return true;
  }
  return false;
}
