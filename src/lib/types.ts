export type Subject = "kanji" | "english" | "math" | "my";
export type Direction = "fwd" | "rev";
export type Mode = "choice" | "typed" | "writing";

export interface BookItem {
  no: number;
  prompt: string;
  answer: string;
  reading?: string;
  sentence?: string;
  example?: string;
  distractors?: string[];
}

export interface Book {
  id: string;
  subject: Subject;
  kind: "drill" | "wordbook" | "template" | "my";
  title: string;
  version: number;
  note?: string;
  items: BookItem[];
}

export interface UserInfo {
  id: string;
  name: string;
  nickname: string | null;
  grade: string | null;
  klass: string | null;
  role: "student" | "teacher" | "admin" | "guest";
  status: "active" | "provisional";
  emailMasked?: string | null;
  rankOptIn: boolean;
}

export interface DeviceInfo {
  id: string;
  deviceName: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface Notice {
  id: string;
  body: string;
  createdAt: string;
  author: string;
}

export interface ProgressEntry {
  /** 初回正答率のもと */
  asked: number;
  correct: number;
  err: number;
  lastAsked: number | null;
  lastWrong: number | null;
  lastOkDay: string | null;
  okDays: number;
  msEma: number | null;
  streak: number;
  level: 0 | 1 | 2 | 3;
  errSeed: number | null;
  /** 最後に復習で正解した */
  reviewed?: boolean;
}

export interface DailyLog {
  cntSelf: number;
  cntChoice: number;
  cntTyped: number;
  cntRanked: number;
  discarded: number;
  sumMs: number;
  studySec: number;
}

/** サーバが返す日次記録（8.2 の daily_log）。date は YYYY-MM-DD */
export interface ServerDaily {
  date: string;
  cntSelf: number;
  cntChoice: number;
  cntTyped: number;
  cntRanked: number;
  discarded: number;
  sumMs: number;
  studySec: number;
}

export interface AnswerEvent {
  eventId: string;
  bookId: string;
  itemId: string;
  dir: Direction;
  mode: Mode;
  correct: boolean;
  ms: number;
  retry: boolean;
  clientAt: number;
}

export interface StoredSession {
  bookId: string;
  size: number;
  /** 範囲・苦手で絞ったときの対象（中断復帰にも引き継ぐ） */
  itemIds?: string[];
  dir: Direction;
  typedEnabled: boolean;
  savedAt: number;
  servedIds: string[];
  retries: Array<{ itemId: string; dueAt: number; times: number; mode: Mode }>;
  retryCount: Record<string, number>;
  extended: number;
  /** 中断時に表示していた問題（4.2 / V11） */
  current?: { itemId: string; mode: Mode; retry: boolean } | null;
  records: Array<{
    itemId: string;
    mode: Mode;
    retry: boolean;
    correct: boolean;
    ms: number;
    prompt: string;
    answer: string;
    tooFast?: boolean;
  }>;
}

export interface StudySettings {
  typedEnabled: boolean;
  sound: boolean;
  dir: Direction;
  /** 手書きキャンバスを出す */
  showCanvas: boolean;
  /** 答えが出たときに自動で読み上げる */
  autoSpeak: boolean;
  /** 答えの横に読み上げボタンを出す */
  speakButton: boolean;
  /** Space/Enter で読み上げる */
  keyboardSpeak: boolean;
  /** 0=遅め 1=少し遅め 2=標準 */
  rateIndex: number;
  /** マイクで答える（音声認識） */
  dictation: boolean;
  /** 文字の大きさの倍率 0.6〜1.4 */
  scale: number;
  /** 問題文の大きさ 0〜4 */
  qSize: number;
  /** 答えの大きさ 0〜4 */
  aSize: number;
  /** 手書きの置き方。overlay=カードの下、left/right=広い画面で横に並べる */
  canvasPosition: "overlay" | "left" | "right";
}

export interface SettingsPreset {
  id: string;
  name: string;
  settings: StudySettings;
}

export interface AppData {
  guestId: string;
  userId: string | null;
  user: UserInfo | null;
  progress: Record<string, ProgressEntry>;
  daily: Record<string, DailyLog>;
  queue: AnswerEvent[];
  activeSession: StoredSession | null;
  settings: StudySettings;
  /** 要復習の星。key は `${bookId}|${itemId}|${dir}` */
  stars: Record<string, boolean>;
  presets: SettingsPreset[];
  lastBookId: string | null;
}
