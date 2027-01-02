/** 組み込み教科のコード、または教員が追加した教科名（例: "VQ", "公共"） */
export type Subject = "kanji" | "english" | "math" | "other" | "my" | (string & {});
export type Direction = "fwd" | "rev";
export type Mode = "choice" | "typed" | "writing";

export interface BookItem {
  /** 番号なしで取り込んだ項目（uid で識別）は null */
  no: number | null;
  uid?: string;
  prompt: string;
  answer: string;
  groupNo?: number;
  pos?: string;
  reading?: string;
  sentence?: string;
  example?: string;
  distractors?: string[];
  /** 明示的な選択肢（正解を含む）。並び順を保持する */
  choices?: string[];
  /** 解答後に見せる意味・説明 */
  explanation?: string;
  /** 数学：式のひな形と変数の範囲（JSON文字列。6.4） */
  gen?: string;
}

export interface Book {
  id: string;
  subject: Subject;
  kind: "drill" | "wordbook" | "template" | "my";
  title: string;
  version: number;
  note?: string;
  items: BookItem[];
  /** 自作テスト：識別用の絵文字 */
  emoji?: string;
  /** 自作テスト：手書きで答えて自己採点する */
  hand?: boolean;
  /** 選択式のときの選択肢の数（4択・6択など）。未設定は既定値 */
  choiceCount?: number;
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
  title?: string | null;
  body: string;
  createdAt: string;
  author: string;
  /** 通常／重要。重要は目立たせて先頭に出す */
  importance?: "normal" | "important";
  /** 自分が既読にしたか（ログイン時のみ意味がある） */
  read?: boolean;
}

/** 共有試験日程、または本人だけが閲覧できる個人日程 */
export interface ExamEvent {
  id: string;
  date: string;
  title: string;
  details: string;
  visibility: "shared" | "private";
}

/** 利用規約と研究協力の回答（同意／不同意）記録。設計書 11.5 */
export interface AccountInfo {
  termsVersion: string | null;
  termsAt: string | null;
  researchConsent: boolean;
  consentAt: string | null;
  /** いま有効な利用規約の版 */
  termsCurrent: string;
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
  /** 解答が属するセット（研究用のset_id。旧キュー互換のため省略可） */
  setId?: string;
  bookId: string;
  itemId: string;
  dir: Direction;
  mode: Mode;
  correct: boolean;
  ms: number;
  retry: boolean;
  clientAt: number;
  /** 数学の乱数の種（6.4）。数学以外は付けない */
  seed?: number;
}

export interface StoredSession {
  bookId: string;
  /** 旧セッション互換。新規セッションでは必ず保存する */
  setId?: string;
  size: number;
  /** 範囲・苦手で絞ったときの対象（中断復帰にも引き継ぐ） */
  itemIds?: string[];
  dir: Direction;
  typedEnabled: boolean;
  /** 選択式の選択肢の数（中断復帰にも引き継ぐ） */
  choiceCount?: number;
  /** 無限モード（終了するまで出し続ける） */
  endless?: boolean;
  timer?: { workMin: number; breakMin: number; longBreakMin: number };
  savedAt: number;
  servedIds: string[];
  retries: Array<{ itemId: string; dueAt: number; times: number; mode: Mode; seed?: number }>;
  retryCount: Record<string, number>;
  extended: number;
  /** 中断までに消化した各問が再出題だったか（中断復帰の位置・残数を合わせる） */
  servedRetries?: boolean[];
  /** 中断時に表示していた問題（4.2 / V11） */
  current?: { itemId: string; mode: Mode; retry: boolean; seed?: number } | null;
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
  /** タイマー学習（分）。教科別設定で変更できる。既定は 25/5/20分。 */
  timerWorkMin: number;
  timerBreakMin: number;
  timerLongBreakMin: number;
  /** 教科別タイマー設定。未設定の教科は共通の既定値を使う */
  timerBySubject: Partial<Record<Subject, { workMin: number; breakMin: number; longBreakMin: number }>>;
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
  /** 選択肢の大きさ 0〜4 */
  cSize: number;
  /** 手書きの置き方。overlay=真ん中（カードの下）、left/right=広い画面で左右に並べる */
  canvasPosition: "auto" | "overlay" | "left" | "right";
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
  lastBookId: string | null;
  /** 試験日ごとの新規枠。日付が変わるまで枠は固定する */
  deadlinePlans: Record<string, {
    deadline: string;
    planDate: string;
    remainingDays: number;
    quota: number;
    shownNew: number;
  }>;
}

/**
 * 項目を識別するキー。番号があれば番号（従来どおり）、
 * API取込で番号なし（no=null）の項目は uid を使う。
 * 進捗・星・出題候補・同期の itemId はすべてこのキーで揃える。
 */
export function itemKey(it: { no?: number | null; uid?: string; prompt?: string }): string {
  if (it.no !== null && it.no !== undefined) return String(it.no);
  return it.uid || it.prompt || "";
}
