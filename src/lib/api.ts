import { AccountInfo, AnswerEvent, Book, BookItem, DeviceInfo, ExamEvent, Notice, ProgressEntry, ServerDaily, UserInfo } from "./types";
import type { MyScope } from "./myTests";

export interface ServerMyTestMeta {
  id: string;
  title: string;
  emoji: string;
  hand: boolean;
  itemCount: number;
  scope: MyScope;
  author: string;
  mine: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ServerMyTest extends ServerMyTestMeta {
  items: BookItem[];
}

export interface MyTestPayload {
  title: string;
  emoji: string;
  hand: boolean;
  scope: MyScope;
  items: Array<{ prompt: string; answer: string; example?: string }>;
}

export interface DiffSummary {
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  answerChanged: number;
  samples: { added: string[]; changed: string[]; removed: string[] };
}

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

interface AppsScriptRunner {
  withSuccessHandler(handler: (value: unknown) => void): AppsScriptRunner;
  withFailureHandler(handler: (error: unknown) => void): AppsScriptRunner;
  call(path: string, request: { method: string; body: string | null; headers: Record<string, string> }): void;
}

declare global {
  interface Window {
    google?: {
      script?: {
        run?: AppsScriptRunner;
      };
    };
  }
}

let csrf: string | null = null;
/** ログイン済み（CSRFトークン取得済み）か。起動直後の送信を避けるために使う */
export const hasSession = () => csrf !== null;
/** セッションが切れたとき（401）やログアウト時に、端末側のログイン状態を消す */
export const clearSession = () => {
  csrf = null;
};

/** GAS HtmlService から配信された画面か */
export function isAppsScript(): boolean {
  return typeof window !== "undefined" && typeof window.google?.script?.run?.call === "function";
}

/** 回線断・タイムアウトで通信できなかった（サーバーに届いて断られたのではない）ことを表すコード */
export const isNetworkError = (error: unknown): boolean =>
  error instanceof ApiError && (error.code === "network" || error.code === "timeout");

async function call<T>(path: string, init?: Omit<RequestInit, "body"> & { body?: unknown; timeoutMs?: number }): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), init?.timeoutMs ?? 12_000);
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (csrf) headers["X-CSRF"] = csrf;
    const requestHeaders = { ...headers, ...(init?.headers as Record<string, string> | undefined) };
    const requestBody = init?.body === undefined ? null : JSON.stringify(init.body);
    const runner = typeof window === "undefined" ? undefined : window.google?.script?.run;
    let status: number;
    let text: string;
    if (runner) {
      const response = await Promise.race([
        new Promise<{ status: number; body: string }>((resolve, reject) => {
          runner
            .withSuccessHandler((value) => {
              const result = value as { status?: unknown; body?: unknown } | null;
              if (typeof result?.status !== "number" || typeof result.body !== "string") {
                reject(new ApiError("bad_response", "中継サーバーの応答を読み取れませんでした"));
                return;
              }
              resolve({ status: result.status, body: result.body });
            })
            .withFailureHandler((error) => {
              const message =
                error && typeof error === "object" && "message" in error && typeof error.message === "string"
                  ? error.message
                  : "中継サーバーに接続できませんでした";
              reject(new ApiError("bridge_error", message));
            })
            .call(path, { method: init?.method ?? "GET", body: requestBody, headers: requestHeaders });
        }),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener("abort", () => reject(new ApiError("timeout", "通信がタイムアウトしました")), { once: true });
        }),
      ]);
      status = response.status;
      text = response.body;
    } else {
      try {
        const res = await fetch(path, {
          ...init,
          headers: requestHeaders,
          credentials: "same-origin",
          signal: controller.signal,
          keepalive: (init as { keepalive?: boolean } | undefined)?.keepalive === true,
          body: requestBody ?? undefined,
        });
        status = res.status;
        text = await res.text();
      } catch (error) {
        // オフラインやタイムアウトで fetch が投げる英語のメッセージ
        // （Failed to fetch / The operation was aborted 等）を画面に出さない
        if (error instanceof DOMException && error.name === "AbortError") {
          throw new ApiError("timeout", "通信がタイムアウトしました。接続を確認して、もう一度お試しください");
        }
        throw new ApiError("network", "通信できませんでした。接続を確認して、もう一度お試しください");
      }
    }
    let json: { ok?: boolean; data?: T; code?: string; message?: string } = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new ApiError("bad_response", "サーバーの応答を読み取れませんでした", status);
    }
    if (status < 200 || status >= 300 || json.ok === false) {
      throw new ApiError(json.code ?? "http_" + status, json.message ?? "通信に失敗しました", status);
    }
    return json.data as T;
  } finally {
    clearTimeout(timeout);
  }
}

export interface BootstrapResponse {
  user: UserInfo | null;
  settings: { typedEnabledDefault: boolean };
  books: Array<{ id: string; subject: string; title: string; version: number; itemCount: number; note?: string }>;
  notices: Notice[];
  /** ログイン時のみ。同意の状態 */
  account?: AccountInfo | null;
  devices: DeviceInfo[];
  progress?: Array<{ k: string; v: Array<number | string | null> }>;
  daily?: ServerDaily[];
  serverTime: number;
  csrf: string;
}

export const api = {
  async bootstrap(): Promise<BootstrapResponse> {
    const data = await call<BootstrapResponse>("/api/bootstrap", { method: "POST", body: {} });
    csrf = data.csrf;
    return data;
  },

  async book(id: string): Promise<{ book: Book; version: number }> {
    return call(`/api/books/${encodeURIComponent(id)}`);
  },

  /** 自作テストの一覧（自分の分＋公開範囲内の共有分）。ログイン必須 */
  async myTests(): Promise<{ tests: ServerMyTestMeta[] }> {
    return call("/api/my-tests");
  },
  /** 自作テストの詳細（問題を含む）。公開範囲外は404 */
  async myTest(id: string): Promise<{ test: ServerMyTest }> {
    return call(`/api/my-tests/${encodeURIComponent(id)}`);
  },
  async createMyTest(body: MyTestPayload): Promise<{ test: ServerMyTest }> {
    return call("/api/my-tests", { method: "POST", body });
  },
  async updateMyTest(id: string, body: MyTestPayload): Promise<{ test: ServerMyTest }> {
    return call(`/api/my-tests/${encodeURIComponent(id)}`, { method: "PUT", body });
  },
  async deleteMyTest(id: string): Promise<{ deleted: boolean }> {
    return call(`/api/my-tests/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  async sync(events: AnswerEvent[], opts?: { keepalive?: boolean }): Promise<{ accepted: number; duplicated: number }> {
    return call("/api/sync", { method: "POST", body: { events }, keepalive: opts?.keepalive });
  },

  async progress(): Promise<{ entries: Array<{ bookId: string; itemId: string; dir: string; state: ProgressEntry }>; weak: Array<{ bookId: string; itemId: string; dir: string; err: number }> }> {
    return call("/api/progress");
  },

  async resetProgress(): Promise<{ reset: boolean; deleted: number }> {
    return call("/api/progress", { method: "DELETE" });
  },

  async emailStart(email: string): Promise<{ sent: boolean; message: string }> {
    return call("/api/auth/email/start", { method: "POST", body: { email } });
  },

  async emailVerify(email: string, code: string): Promise<{ user: UserInfo; csrf: string; isNew: boolean }> {
    const d = await call<{ user: UserInfo; csrf: string; isNew: boolean }>("/api/auth/email/verify", {
      method: "POST",
      body: { email, code },
    });
    csrf = d.csrf;
    return d;
  },

  async claimStart(grade: string, klass: string, schoolNo: string, familyName: string, email: string): Promise<{ sent: boolean }> {
    return call("/api/auth/claim/start", { method: "POST", body: { grade, klass, schoolNo, familyName, email } });
  },

  /** Chromebook で先にログインした人が個人メールを登録する（10.2 / A5） */
  async linkRegister(email: string, email2: string): Promise<{ registered: boolean }> {
    return call("/api/auth/link/register", { method: "POST", body: { email, email2 } });
  },

  /** 学校アカウントのIDトークンで自動ログインする（10.1 / A1） */
  async schoolLogin(): Promise<{ user: UserInfo; csrf: string }> {
    const data = await call<{ user: UserInfo; csrf: string }>("/api/auth/school", {
      method: "POST",
      body: {},
    });
    csrf = data.csrf;
    return data;
  },

  /** 学校側で、本人宛ての仮アカウント一覧を見る（10.3 / A6） */
  async claims(): Promise<{ claims: Array<{ id: string; grade: string; klass: string; name: string; emailMasked: string }> }> {
    return call("/api/auth/claims");
  },

  /** 「自分です」=統合 / 「違います」=破棄 */
  async resolveClaim(id: string, merge: boolean): Promise<{ merged?: boolean; discarded?: boolean }> {
    return call(`/api/auth/claims/${encodeURIComponent(id)}/resolve`, { method: "POST", body: { merge } });
  },

  async logout(): Promise<void> {
    await call("/api/auth/logout", { method: "POST", body: {} });
    csrf = null;
  },

  async revokeDevice(id: string): Promise<void> {
    await call(`/api/devices/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  async ranking(period: "week" | "month" = "week"): Promise<{ period?: string; classRanking: Array<{ klass: string; avg: number; people?: number }>; personal: Array<{ nickname: string; count: number }>; me: { rank: number | null; count: number } }> {
    return call(`/api/ranking?period=${period}`);
  },

  /** 教材の取込（教員）。preview で差分、commit で確定（M1/M2/M4） */
  async importBook(body: Record<string, unknown>): Promise<{ preview: boolean; summary: DiffSummary; version?: number }> {
    return call("/api/teacher/books/import", { method: "POST", body });
  },

  /** 教材の設定（教員）。選択肢の数など */
  async updateBookSettings(id: string, body: { choiceCount: number | null }): Promise<{ choiceCount?: number }> {
    return call(`/api/teacher/books/${encodeURIComponent(id)}/settings`, { method: "PUT", body });
  },

  async notices(): Promise<{ notices: Notice[] }> {
    return call("/api/notices");
  },

  async exams(): Promise<{ exams: ExamEvent[] }> {
    return call("/api/exams");
  },
  async createExam(body: { date: string; title: string; details?: string; visibility: ExamEvent["visibility"] }): Promise<{ exam: ExamEvent }> {
    return call("/api/exams", { method: "POST", body });
  },
  async updateExam(id: string, body: { date: string; title: string; details?: string }): Promise<{ updated: boolean }> {
    return call(`/api/exams/${encodeURIComponent(id)}`, { method: "PUT", body });
  },
  async deleteExam(id: string): Promise<{ deleted: boolean }> {
    return call(`/api/exams/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  /** 監査ログ（T1）。教員・管理者だけ */
  async audit(limit = 100): Promise<{ entries: Array<{ id: string; action: string; targetId: string | null; actor: string; createdAt: string }> }> {
    return call(`/api/audit?limit=${limit}`);
  },

  /** ニックネーム・ランキング参加・同意（設計書 4.5 / 11.5）。渡した項目だけ変える */
  async updateMe(body: { nickname?: string | null; rankOptIn?: boolean; researchConsent?: boolean; termsVersion?: string }): Promise<{ nickname: string | null; rankOptIn: boolean; account: AccountInfo }> {
    return call("/api/me", { method: "POST", body });
  },

  /** アカウントと学習記録をすぐに削除する（11.7）。確認語「削除」が要る */
  async deleteMe(): Promise<{ deleted: boolean }> {
    const r = await call<{ deleted: boolean }>("/api/me", { method: "DELETE", body: { confirm: "削除" } });
    csrf = null;
    return r;
  },

  /** お知らせを既読にする */
  async markNoticesRead(ids: string[]): Promise<{ marked: number }> {
    return call("/api/notices/read", { method: "POST", body: { ids } });
  },

  /** お知らせの配信管理（教員・管理者） */
  async createNotice(body: { title?: string; body: string; importance: "normal" | "important" }): Promise<{ id: string }> {
    return call("/api/teacher/notices", { method: "POST", body });
  },
  async updateNotice(id: string, body: { title?: string; body: string; importance: "normal" | "important" }): Promise<{ updated: boolean }> {
    return call(`/api/teacher/notices/${encodeURIComponent(id)}`, { method: "PUT", body });
  },
  async deleteNotice(id: string): Promise<{ deleted: boolean }> {
    return call(`/api/teacher/notices/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  /** クラスの集計（個人は含まない。9.1） */
  async classAnalytics(): Promise<{ classes: ClassSummary[] }> {
    return call("/api/analytics/class");
  },

  /** 教員向けの日別学習状況（個人記録の閲覧は監査ログに記録） */
  async dailyActivity(params: { date: string; grade: string; klass: string; schoolNo?: string }): Promise<DailyActivityResponse> {
    const query = new URLSearchParams({ date: params.date, grade: params.grade, klass: params.klass });
    if (params.schoolNo) query.set("schoolNo", params.schoolNo);
    return call(`/api/teacher/daily-activity?${query.toString()}`);
  },

  /** 研究用データの書き出し（管理者のみ。仮名化済み・同意者のみ。11.5） */
  async exportResearch(format: "json" | "csv"): Promise<{ format: string; participants: number; daily?: unknown[]; items?: unknown[]; research?: unknown[]; dailyCsv?: string; itemsCsv?: string; researchCsv?: string }> {
    return call("/api/export/research", { method: "POST", body: { format } });
  },
};

export interface ClassSummary {
  grade: string | null;
  klass: string;
  students: number;
  activeWeek: number;
  inactiveWeek: number;
  answersWeek: number;
  weakItems: Array<{ bookId: string; itemId: string; prompt: string; subject: string; title: string; asked: number; wrongRate: number }>;
}

export interface DailyActivityBook {
  bookId: string;
  subject: string;
  title: string;
  cntSelf: number;
  cntChoice: number;
  cntTyped: number;
  cntRanked: number;
  studySec: number;
}

export interface DailyActivityStudent {
  grade: string;
  klass: string;
  schoolNo: string;
  total: {
    answers: number;
    cntSelf: number;
    cntChoice: number;
    cntTyped: number;
    cntRanked: number;
    studySec: number;
  };
  breakdownAvailable: boolean;
  books: DailyActivityBook[];
}

export interface DailyActivityResponse {
  date: string;
  grade: string;
  klass: string;
  schoolNo: string | null;
  students: DailyActivityStudent[];
}
