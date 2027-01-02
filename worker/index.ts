import { applyAnswer, clampAnswerMs, computeWeight, emptyState, timeSuspicious } from "../src/engine/scoring";
import type { ItemState, QuestionMode } from "../src/engine/types";
import { diffBook, makeDistractors, summarizeDiff, validateImportBook, type ExistingItem } from "./import";
import { parseChoiceCount } from "../src/lib/choiceCount";
import { attendanceNumbers, canTouchClaim, classNumber, matchesRosterIdentity, normalizeGrade, sameSchoolNo } from "./claims";
import { assertSafeTables, retentionPlan } from "./retention";
import { decideRosterLink } from "./roster";
import { deviceNameFromUA } from "./device";
import { TERMS_VERSION, checkNickname, checkNotice, pseudonymId, toCsv } from "./account";
export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_ORIGIN?: string;
  EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
  DEMO_EMAILS?: string;
  GOOGLE_CLIENT_ID?: string;
  SCHOOL_DOMAIN?: string;
  GOOGLE_JWKS_URL?: string;
  GAS_BRIDGE_SECRET?: string;
  ENVIRONMENT?: string;
  /** 研究用の仮名ID(pid)を計算する秘密鍵（11.5）。別管理。未設定なら書き出しを拒否する */
  RESEARCH_PID_KEY?: string;
}

const MAX_BODY = 256 * 1024;
const MAX_EVENTS = 50;
/**
 * 設計書 10.4: Cookie は HttpOnly / Secure / SameSite=Strict、名前に __Host- を付ける。
 * __Host- は Secure が必須なので、ローカルの http では付けない（本番は必ず https）。
 */
const sessionCookieName = (req: Request) => (isSecure(req) ? "__Host-tps_session" : "tps_session");
const csrfCookieName = (req: Request) => (isSecure(req) ? "__Host-tps_csrf" : "tps_csrf");

// ── 共通 ──────────────────────────────────────────────
function isSecure(req: Request): boolean {
  return new URL(req.url).protocol === "https:";
}


/**
 * Set-Cookie は1つのヘッダに「, 」で連結してはいけない（ブラウザが2つ目を捨てる）。
 * ここでは配列を受け取り、Headers.append で別々のヘッダとして返す（受け入れテスト D7）。
 */
type ExtraHeaders = Record<string, string | string[]>;

function withHeaders(base: Record<string, string>, extra: ExtraHeaders): Headers {
  const headers = new Headers(base);
  for (const [k, v] of Object.entries(extra)) {
    if (Array.isArray(v)) v.forEach((one) => headers.append(k, one));
    else headers.set(k, v);
  }
  return headers;
}

const json = (data: unknown, status = 200, extra: ExtraHeaders = {}) =>
  new Response(JSON.stringify({ ok: status < 400, data }), {
    status,
    headers: withHeaders(
      {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      },
      extra,
    ),
  });

const fail = (code: string, message: string, status = 400, extra: ExtraHeaders = {}) =>
  new Response(JSON.stringify({ ok: false, code, message }), {
    status,
    headers: withHeaders({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, extra),
  });

const nowISO = () => new Date().toISOString();
const isCalendarDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
function checkExamFields(body: unknown):
  | { ok: true; date: string; title: string; details: string }
  | { ok: false; message: string } {
  if (!body || typeof body !== "object") return { ok: false, message: "日程の内容が不正です" };
  const value = body as Record<string, unknown>;
  const date = value.date;
  const title = typeof value.title === "string" ? value.title.trim() : "";
  const details = typeof value.details === "string" ? value.details.trim() : "";
  if (!isCalendarDate(date)) return { ok: false, message: "日付を正しく指定してください" };
  if (!title || title.length > 80) return { ok: false, message: "試験名は1〜80文字です" };
  if (details.length > 500) return { ok: false, message: "詳細は500文字までです" };
  return { ok: true, date, title, details };
}

/** お知らせを画面に返す形へ。importance は normal / important のどちらか。 */
const noticeOut = (n: Record<string, unknown>) => ({
  id: n.id,
  title: (n.title as string | null) ?? null,
  body: n.body,
  importance: n.importance === "important" ? "important" : "normal",
  author: n.author,
  createdAt: n.created_at,
  read: Number(n.is_read) === 1,
});
const examOut = (row: Record<string, unknown>) => ({
  id: String(row.id),
  date: String(row.date),
  title: String(row.title),
  details: String(row.details ?? ""),
  visibility: row.owner_id === null ? "shared" as const : "private" as const,
});
const uuid = () => crypto.randomUUID();

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 共有秘密を定数時間で比較する */
async function secretsEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}

function cookie(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

function setCookie(req: Request, name: string, value: string, opts: { maxAge?: number; httpOnly?: boolean } = {}): string {
  const bits = [`${name}=${encodeURIComponent(value)}`, "Path=/", "SameSite=Strict"];
  if (opts.maxAge !== undefined) bits.push(`Max-Age=${opts.maxAge}`);
  if (opts.httpOnly !== false) bits.push("HttpOnly");
  if (isSecure(req)) bits.push("Secure");
  return bits.join("; ");
}

function clearCookie(req: Request, name: string): string {
  return setCookie(req, name, "", { maxAge: 0 });
}

// ── レート制限（D1、固定窓）────────────────────────────
async function rateLimit(env: Env, bucket: string, limit: number, windowSec: number): Promise<boolean> {
  const now = Date.now();
  const row = await env.DB.prepare("SELECT count, window_start FROM rate_limits WHERE bucket = ?").bind(bucket).first<{ count: number; window_start: string }>();
  const start = row ? Date.parse(row.window_start) : 0;
  if (!row || now - start > windowSec * 1000) {
    await env.DB.prepare("INSERT INTO rate_limits (bucket, count, window_start) VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=1, window_start=excluded.window_start")
      .bind(bucket, new Date(now).toISOString())
      .run();
    return true;
  }
  if (row.count >= limit) return false;
  await env.DB.prepare("UPDATE rate_limits SET count = count + 1 WHERE bucket = ?").bind(bucket).run();
  return true;
}

// ── 認証 ──────────────────────────────────────────────
interface SessionUser {
  sessionId: string;
  csrf: string;
  user: {
    id: string;
    name: string;
    nickname: string | null;
    grade: string | null;
    klass: string | null;
    role: "student" | "teacher" | "admin" | "guest";
    status: "active" | "provisional";
    rankOptIn: boolean;
    emailMasked: string | null;
  };
}

async function currentSession(env: Env, req: Request): Promise<SessionUser | null> {
  const token = cookie(req, sessionCookieName(req));
  if (!token) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT s.id AS sid, s.csrf, s.absolute_expires_at, s.revoked_at,
            u.id, u.name, u.nickname, u.grade, u.klass, u.role, u.status, u.rank_opt_in,
            e.email_enc
       FROM sessions s JOIN users u ON u.id = s.user_id
       LEFT JOIN email_auth e ON e.user_id = u.id AND e.status = 'verified'
      WHERE s.token_hash = ?`,
  )
    .bind(hash)
    .first<Record<string, unknown>>();
  if (!row) return null;
  if (row.revoked_at) return null;
  if (Date.parse(String(row.absolute_expires_at)) < Date.now()) return null;
  await env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").bind(nowISO(), row.sid).run();
  // email_enc には最初からマスク済みの値だけを入れる（平文を持たない）。
  // 古い行が平文のまま残っていても、ここで二重マスクにはなるが全文は出ない。
  const email = row.email_enc ? (String(row.email_enc).includes("***") ? String(row.email_enc) : maskEmail(String(row.email_enc))) : null;
  return {
    sessionId: String(row.sid),
    csrf: String(row.csrf),
    user: {
      id: String(row.id),
      name: String(row.name ?? ""),
      nickname: (row.nickname as string) ?? null,
      grade: (row.grade as string) ?? null,
      klass: (row.klass as string) ?? null,
      role: String(row.role) as SessionUser["user"]["role"],
      status: String(row.status) as "active" | "provisional",
      rankOptIn: Number(row.rank_opt_in) === 1,
      emailMasked: email,
    },
  };
}

function maskEmail(e: string): string {
  const [name, domain] = e.split("@");
  if (!domain) return "***";
  const head = name.slice(0, 2);
  return `${head}${"*".repeat(Math.max(1, name.length - 2))}@${domain}`;
}

async function createSession(env: Env, req: Request, userId: string, deviceName: string): Promise<{ cookie: string; csrf: string }> {
  const token = uuid() + uuid();
  const hash = await sha256(token);
  const csrf = uuid();
  const now = Date.now();
  const id = uuid();
  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, csrf, device_name, created_at, last_seen_at, absolute_expires_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  )
    .bind(id, userId, hash, csrf, deviceName.slice(0, 80), nowISO(), nowISO(), new Date(now + 90 * 864e5).toISOString())
    .run();
  // 5台まで: 古い端末を失効
  const devices = await env.DB.prepare(
    "SELECT id FROM sessions WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC",
  )
    .bind(userId)
    .all<{ id: string }>();
  const excess = devices.results.slice(5);
  for (const d of excess) {
    await env.DB.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ?").bind(nowISO(), d.id).run();
  }
  return { cookie: setCookie(req, sessionCookieName(req), token, { maxAge: 30 * 86400 }), csrf };
}

// ── CSRF ──────────────────────────────────────────────
function csrfOk(req: Request, session: SessionUser | null): boolean {
  const header = req.headers.get("x-csrf");
  if (!header) return false;
  if (session) return header === session.csrf;
  // ゲストは Cookie の値と一致すればよい（二重送信トークン）
  return header === cookie(req, csrfCookieName(req));
}

function originOk(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // 同一オリジンの fetch は Origin を付けない場合がある
  return origin === new URL(req.url).origin;
}

// ── 入力検証 ──────────────────────────────────────────
type Validation = { ok: true; value: unknown } | { ok: false; message: string };

function validateEvents(body: unknown): Validation {
  if (!body || typeof body !== "object") return { ok: false, message: "本文が不正です" };
  const events = (body as { events?: unknown }).events;
  if (!Array.isArray(events)) return { ok: false, message: "events が配列ではありません" };
  if (events.length > MAX_EVENTS) return { ok: false, message: `1回の送信は${MAX_EVENTS}件までです` };
  const out: Array<Record<string, unknown>> = [];
  const now = Date.now();
  for (const e of events) {
    if (!e || typeof e !== "object") return { ok: false, message: "イベントの形が不正です" };
    const v = e as Record<string, unknown>;
    if (typeof v.eventId !== "string" || v.eventId.length > 64) return { ok: false, message: "eventId が不正です" };
    if (v.setId !== undefined && (typeof v.setId !== "string" || v.setId.length > 64)) return { ok: false, message: "setId が不正です" };
    if (typeof v.bookId !== "string" || v.bookId.length > 64) return { ok: false, message: "bookId が不正です" };
    if (typeof v.itemId !== "string" || v.itemId.length > 64) return { ok: false, message: "itemId が不正です" };
    if (v.dir !== "fwd" && v.dir !== "rev") return { ok: false, message: "dir が不正です" };
    if (v.mode !== "choice" && v.mode !== "typed" && v.mode !== "writing") return { ok: false, message: "mode が不正です" };
    if (typeof v.correct !== "boolean") return { ok: false, message: "correct が不正です" };
    if (typeof v.retry !== "boolean") return { ok: false, message: "retry が不正です" };
    if (typeof v.ms !== "number" || !Number.isFinite(v.ms) || v.ms < 0) return { ok: false, message: "ms が不正です" };
    if (typeof v.clientAt !== "number" || !Number.isFinite(v.clientAt)) return { ok: false, message: "clientAt が不正です" };
    // 6.4: 数学の出題の乱数の種。誤答した種を err_seed に残す（無い解答は null）
    let seed: number | null = null;
    if (v.seed !== undefined && v.seed !== null) {
      if (typeof v.seed !== "number" || !Number.isInteger(v.seed) || v.seed < 0 || v.seed > 0xffffffff) return { ok: false, message: "seed が不正です" };
      seed = v.seed;
    }
    // 5分を超えて未来ならサーバ時刻、30日より古いものは拒否
    let clientAt = v.clientAt;
    if (clientAt > now + 5 * 60_000) clientAt = now;
    if (clientAt < now - 30 * 864e5) return { ok: false, message: "30日より古い解答は受け付けられません" };
    out.push({
      eventId: v.eventId,
      setId: typeof v.setId === "string" ? v.setId : undefined,
      bookId: v.bookId,
      itemId: v.itemId,
      dir: v.dir,
      mode: v.mode,
      correct: v.correct,
      retry: v.retry,
      ms: Math.min(60_000, v.ms),
      clientAt,
      seed,
    });
  }
  return { ok: true, value: out };
}

// ── 自作テスト（設計書 6.5 / 8.2）─────────────────────
type MyTestScope = "self" | "class" | "grade";
interface MyTestInput {
  title: string;
  emoji: string;
  hand: boolean;
  scope: MyTestScope;
  items: Array<{ prompt: string; answer: string; example?: string }>;
}

/** 画面と同じく、入力がちょうど1つの絵文字（異体字セレクタ・ZWJを含む）かを確かめる */
function normalizeEmoji(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (s === "" || s.length > 24) return null;
  try {
    const Seg = (Intl as unknown as {
      Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> };
    }).Segmenter;
    if (Seg) {
      const parts = [...new Seg("ja", { granularity: "grapheme" }).segment(s)];
      if (parts.length !== 1) return null;
    } else if ([...s].length !== 1) {
      return null;
    }
  } catch {
    if ([...s].length !== 1) return null;
  }
  return /\p{Extended_Pictographic}/u.test(s) ? s : null;
}

const emojiKeyOf = (e: string) => e.replace(/\uFE0F/g, "");

function parseMyTestInput(body: unknown): { ok: true; value: MyTestInput } | { ok: false; message: string } {
  if (!body || typeof body !== "object") return { ok: false, message: "本文が不正です" };
  const b = body as Record<string, unknown>;
  const title = typeof b.title === "string" ? b.title.trim() : "";
  if (!title) return { ok: false, message: "テストの名前を入力してください" };
  if ([...title].length > 30) return { ok: false, message: "名前は30文字までです" };
  // 絵文字は任意。空・未指定なら空のまま保存する（入力されたときだけ1絵文字か確認）
  const rawEmoji = b.emoji === undefined || b.emoji === null ? "" : b.emoji;
  const emoji = typeof rawEmoji === "string" && rawEmoji.trim() === "" ? "" : normalizeEmoji(rawEmoji);
  if (emoji === null) return { ok: false, message: "絵文字を入れるなら1つだけにしてください" };
  const hand = b.hand === true;
  const scope = b.scope === undefined ? "self" : b.scope;
  if (scope !== "self" && scope !== "class" && scope !== "grade") return { ok: false, message: "公開範囲が不正です" };
  if (!Array.isArray(b.items)) return { ok: false, message: "問題がありません" };
  if (b.items.length < 1) return { ok: false, message: "問題が1問以上必要です" };
  if (b.items.length > 500) return { ok: false, message: "問題は500問までです" };
  const items: MyTestInput["items"] = [];
  const seen = new Set<string>();
  for (let i = 0; i < b.items.length; i++) {
    const raw = b.items[i];
    if (!raw || typeof raw !== "object") return { ok: false, message: `${i + 1}問目の形が不正です` };
    const it = raw as Record<string, unknown>;
    const prompt = typeof it.prompt === "string" ? it.prompt.trim() : "";
    const answer = typeof it.answer === "string" ? it.answer.trim() : "";
    const example = typeof it.example === "string" ? it.example.trim() : "";
    if (!prompt || !answer) return { ok: false, message: `${i + 1}問目に問題と答えが必要です` };
    if ([...prompt].length > 200 || [...answer].length > 200 || [...example].length > 200) {
      return { ok: false, message: `${i + 1}問目が長すぎます（200文字まで）` };
    }
    const key = `${prompt}|${answer}`;
    if (seen.has(key)) return { ok: false, message: `${i + 1}問目が重複しています` };
    seen.add(key);
    items.push({ prompt, answer, ...(example ? { example } : {}) });
  }
  return { ok: true, value: { title, emoji, hand, scope, items } };
}

/** 作成者はニックネームだけで表す。本名（users.name）は絶対に使わない */
const authorOf = (nickname: unknown) => {
  const n = typeof nickname === "string" ? nickname.trim() : "";
  return n || "名無し";
};

function myTestMetaOut(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    title: String(r.title),
    emoji: String(r.emoji ?? "📝"),
    hand: Number(r.hand) === 1,
    itemCount: Number(r.item_count ?? 0),
    scope: String(r.scope) as MyTestScope,
    author: authorOf(r.author),
    mine: Number(r.mine) === 1,
    createdAt: (r.created_at as string | null) ?? null,
    updatedAt: (r.updated_at as string | null) ?? null,
  };
}

function scopeTargetFor(scope: MyTestScope, user: SessionUser["user"]): { ok: true; target: string | null } | { ok: false; message: string } {
  if (scope === "self") return { ok: true, target: null };
  if (scope === "class") {
    if (!user.klass) return { ok: false, message: "クラスが登録されていないため、クラスには公開できません" };
    const cls = classNumber(user.klass, user.grade) ?? user.klass;
    const grade = normalizeGrade(user.grade);
    // 学年も含めて保存する（"1" だけだと他学年の同じ組番号と衝突する）
    return { ok: true, target: grade ? `${grade}-${cls}` : cls };
  }
  if (!user.grade) return { ok: false, message: "学年が登録されていないため、学年には公開できません" };
  return { ok: true, target: normalizeGrade(user.grade) ?? user.grade };
}

/** 自分または公開範囲内（クラス・学年）の自作テストか */
function canViewMyTest(
  user: SessionUser["user"],
  row: { owner_id?: unknown; scope?: unknown; scope_target?: unknown },
): boolean {
  if (user.role === "guest") return false;
  if (String(row.owner_id ?? "") === user.id) return true;
  if (row.scope === "class" && user.klass) {
    const mine = classNumber(user.klass, user.grade);
    const targetRaw = String(row.scope_target ?? "");
    const target = classNumber(targetRaw, user.grade);
    if (mine === null || target === null || mine !== target) return false;
    // 学年入りの scope_target（例 "3-1"）は classNumber 側で学年違いを弾く。
    // 旧形式で組番号だけの行は、作成者の学年（owner_grade）と比較して他学年へ漏らさない。
    const hasGrade = /^\d+\D+\d+$/.test(targetRaw);
    if (!hasGrade) {
      const ownerGrade = normalizeGrade((row as { owner_grade?: unknown }).owner_grade as string | null | undefined);
      if (ownerGrade && normalizeGrade(user.grade) !== ownerGrade) return false;
    }
    return true;
  }
  if (row.scope === "grade" && user.grade && normalizeGrade(String(row.scope_target ?? "")) === normalizeGrade(user.grade)) return true;
  return false;
}

// ── 解答イベントの適用 ────────────────────────────────
interface EventRow {
  eventId: string;
  setId?: string;
  bookId: string;
  itemId: string;
  dir: "fwd" | "rev";
  mode: QuestionMode;
  correct: boolean;
  retry: boolean;
  ms: number;
  clientAt: number;
  /** 数学の乱数の種（6.4）。数学以外は null */
  seed?: number | null;
}

interface StateRow {
  asked: number;
  correct: number;
  err: number;
  last_asked: number | null;
  last_wrong: number | null;
  last_ok_day: string | null;
  ok_days: number;
  ms_ema: number | null;
  streak: number;
  level: number;
  err_seed: number | null;
}

function rowToState(r: StateRow | null): ItemState {
  if (!r) return emptyState();
  return {
    asked: r.asked,
    correct: r.correct,
    err: r.err,
    lastAsked: r.last_asked,
    lastWrong: r.last_wrong,
    lastOkDay: r.last_ok_day,
    okDays: r.ok_days,
    msEma: r.ms_ema,
    streak: r.streak,
    level: (Math.min(3, Math.max(0, r.level)) as ItemState["level"]),
    errSeed: r.err_seed,
  };
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const chunk = <T,>(list: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

interface DayTotals {
  cnt_self: number;
  cnt_choice: number;
  cnt_typed: number;
  cnt_ranked: number;
  discarded: number;
  sum_ms: number;
  study_sec: number;
}

interface BookDayTotals {
  user_id: string;
  date: string;
  book_id: string;
  cnt_self: number;
  cnt_choice: number;
  cnt_typed: number;
  cnt_ranked: number;
  study_sec: number;
}

/**
 * 設計書 13.2 V6: sync 50件を300ms以内。1件ずつD1を叩くと1秒を超えるので、
 * 重複判定・状態の読み出し・書き込み・日次集計をまとめて行う。
 * 状態の加算はイベントの順序に依存するので、計算自体は順番どおりに行う。
 */
async function applyEvents(env: Env, userId: string, events: EventRow[]): Promise<{ accepted: number; duplicated: number }> {
  if (events.length === 0) return { accepted: 0, duplicated: 0 };
  const norm: EventRow[] = events.map((ev) => ({
    ...ev,
    itemId: ev.itemId.includes(":") ? ev.itemId : `${ev.bookId}:${ev.itemId}`,
  }));

  // 1) event_id の重複をまとめて判定（INSERT OR IGNORE の changes で判定）
  //    状態の読み出しは重複判定と独立なので、同時に走らせて往復を減らす（V6）。
  const receivedAt = nowISO();
  const itemIds = [...new Set(norm.map((ev) => ev.itemId))];
  const [insResults, stateRows] = await Promise.all([
    env.DB.batch(
      norm.map((ev) => env.DB.prepare("INSERT OR IGNORE INTO sync_events (event_id, user_id, received_at) VALUES (?,?,?)").bind(ev.eventId, userId, receivedAt)),
    ),
    (async () => {
      const all: Array<StateRow & { item_id: string; dir: string }> = [];
      for (const part of chunk(itemIds, 40)) {
        const rows = await env.DB.prepare(
          `SELECT item_id, dir, asked, correct, err, last_asked, last_wrong, last_ok_day, ok_days, ms_ema, streak, level, err_seed
             FROM item_state WHERE user_id = ? AND item_id IN (${part.map(() => "?").join(",")})`,
        )
          .bind(userId, ...part)
          .all<StateRow & { item_id: string; dir: string }>();
        all.push(...rows.results);
      }
      return all;
    })(),
  ]);
  const fresh: EventRow[] = [];
  let duplicated = 0;
  norm.forEach((ev, i) => {
    if (insResults[i]?.meta?.changes) fresh.push(ev);
    else duplicated += 1;
  });
  if (fresh.length === 0) return { accepted: 0, duplicated };

  // 2) 既存の学習状態を Map に
  const states = new Map<string, ItemState>();
  for (const r of stateRows) states.set(`${r.item_id}\u0000${r.dir}`, rowToState(r));

  // 3) 順番どおりに状態を更新してメモリに持つ
  // 5.7: 送信全体の解答時間が経過時間より明らかに長いときは、時間だけを評価から外す
  const suspicious = timeSuspicious(fresh.map((e) => ({ clientAt: e.clientAt, ms: e.ms, mode: e.mode })));
  const touched = new Map<string, { itemId: string; dir: "fwd" | "rev"; state: ItemState; clientAt: number }>();
  const days = new Map<string, DayTotals>();
  const bookDays = new Map<string, BookDayTotals>();
  const researchStatements: ReturnType<typeof env.DB.prepare>[] = [];
  let researchPid: string | null = null;
  let researchConsentAt: string | null = null;
  if (env.RESEARCH_PID_KEY) {
    const consent = await env.DB.prepare("SELECT research_consent, consent_at FROM users WHERE id=?")
      .bind(userId)
      .first<{ research_consent: number; consent_at: string | null }>();
    if (Number(consent?.research_consent) === 1) {
      researchPid = await pseudonymId(env.RESEARCH_PID_KEY, userId);
      researchConsentAt = consent?.consent_at ?? nowISO();
    }
  }
  for (const ev of fresh) {
    const key = `${ev.itemId}\u0000${ev.dir}`;
    const state = states.get(key) ?? emptyState();
    const valid = ev.ms >= 1200 || ev.mode === "writing";
    const ms = clampAnswerMs(ev.ms);

    if (!valid) {
      // 連打は記録しない（daily_log の discarded のみ）
    } else if (ev.retry) {
      state.lastAsked = ev.clientAt;
      // 復習で正解したら、誤答の種は役目を終える
      if (ev.correct) state.errSeed = null;
    } else if (state.lastAsked !== null && ev.clientAt <= state.lastAsked) {
      // 古いイベントは回数だけ加算し、状態は巻き戻さない
      state.asked += 1;
      if (ev.correct) state.correct += 1;
    } else {
      const next = applyAnswer({ state, mode: ev.mode, correct: ev.correct, ms, isRetry: false, ignoreTime: suspicious }, ev.clientAt);
      Object.assign(state, next);
      // 6.4: 誤答した種を残す。正解したら消す
      state.errSeed = ev.correct ? null : ev.seed ?? state.errSeed ?? null;
    }
    states.set(key, state);
    touched.set(key, { itemId: ev.itemId, dir: ev.dir, state, clientAt: ev.clientAt });

    // 日次は日付ごとに合算
    const date = dayOf(ev.clientAt);
    const d = days.get(date) ?? { cnt_self: 0, cnt_choice: 0, cnt_typed: 0, cnt_ranked: 0, discarded: 0, sum_ms: 0, study_sec: 0 };
    const bookKey = `${date}\u0000${ev.bookId}`;
    const bookDay = bookDays.get(bookKey) ?? {
      user_id: userId,
      date,
      book_id: ev.bookId,
      cnt_self: 0,
      cnt_choice: 0,
      cnt_typed: 0,
      cnt_ranked: 0,
      study_sec: 0,
    };
    if (valid) {
      if (ev.mode === "writing") {
        d.cnt_self += 1;
        bookDay.cnt_self += 1;
      } else if (ev.mode === "typed") {
        d.cnt_typed += 1;
        bookDay.cnt_typed += 1;
      } else {
        d.cnt_choice += 1;
        bookDay.cnt_choice += 1;
      }
      if (ev.correct && !ev.retry) {
        d.cnt_ranked += 1;
        bookDay.cnt_ranked += 1;
      }
      // 時間の整合が取れない送信は、時間の合計に足さない（5.7）
      if (!suspicious) {
        d.sum_ms += ms;
        d.study_sec += Math.round(ms / 1000);
        bookDay.study_sec += Math.round(ms / 1000);
      }
    } else {
      d.discarded += 1;
    }
    days.set(date, d);
    if (valid) bookDays.set(bookKey, bookDay);
    // 11.5: 同じ測定（pid, set_id, phase）は1行にまとめ、初回の正解数を積む。再出題は含めない
    if (valid && !ev.retry && researchPid && researchConsentAt) {
      researchStatements.push(
        env.DB.prepare(
          `INSERT INTO research_data (pid,set_id,phase,score,consent_at) VALUES (?,?,?,?,?)
           ON CONFLICT(pid,set_id,phase) DO UPDATE SET score=research_data.score+excluded.score`,
        ).bind(researchPid, ev.setId ?? ev.eventId, ev.mode, ev.correct ? 1 : 0, researchConsentAt),
      );
    }
  }

  // 4) 書き込みはまとめて
  const stateStatements = [...touched.values()].map(({ itemId, dir, state, clientAt }) =>
    env.DB.prepare(
      `INSERT INTO item_state (user_id,item_id,dir,asked,correct,err,last_asked,last_wrong,last_ok_day,ok_days,ms_ema,streak,level,err_seed,client_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id,item_id,dir) DO UPDATE SET
         asked=excluded.asked, correct=excluded.correct, err=excluded.err,
         last_asked=excluded.last_asked, last_wrong=excluded.last_wrong, last_ok_day=excluded.last_ok_day,
         ok_days=excluded.ok_days, ms_ema=excluded.ms_ema, streak=excluded.streak, level=excluded.level,
         err_seed=excluded.err_seed, client_at=excluded.client_at`,
    ).bind(
      userId,
      itemId,
      dir,
      state.asked,
      state.correct,
      state.err,
      state.lastAsked,
      state.lastWrong,
      state.lastOkDay,
      state.okDays,
      state.msEma,
      state.streak,
      state.level,
      state.errSeed,
      clientAt,
    ),
  );
  const dayStatements = [...days.entries()].map(([date, d]) =>
    env.DB.prepare(
      `INSERT INTO daily_log (user_id,date,cnt_self,cnt_choice,cnt_typed,cnt_ranked,discarded,sum_ms,study_sec)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id,date) DO UPDATE SET
         cnt_self=cnt_self+excluded.cnt_self,
         cnt_choice=cnt_choice+excluded.cnt_choice,
         cnt_typed=cnt_typed+excluded.cnt_typed,
         cnt_ranked=cnt_ranked+excluded.cnt_ranked,
         discarded=discarded+excluded.discarded,
         sum_ms=sum_ms+excluded.sum_ms,
         study_sec=study_sec+excluded.study_sec`,
    ).bind(userId, date, d.cnt_self, d.cnt_choice, d.cnt_typed, d.cnt_ranked, d.discarded, d.sum_ms, d.study_sec),
  );
  const bookDayStatements = [...bookDays.values()].map((d) =>
    env.DB.prepare(
      `INSERT INTO daily_book_log (user_id,date,book_id,cnt_self,cnt_choice,cnt_typed,cnt_ranked,study_sec)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id,date,book_id) DO UPDATE SET
         cnt_self=cnt_self+excluded.cnt_self,
         cnt_choice=cnt_choice+excluded.cnt_choice,
         cnt_typed=cnt_typed+excluded.cnt_typed,
         cnt_ranked=cnt_ranked+excluded.cnt_ranked,
         study_sec=study_sec+excluded.study_sec`,
    ).bind(d.user_id, d.date, d.book_id, d.cnt_self, d.cnt_choice, d.cnt_typed, d.cnt_ranked, d.study_sec),
  );
  for (const part of chunk([...stateStatements, ...dayStatements, ...bookDayStatements, ...researchStatements], 40)) {
    await env.DB.batch(part);
  }
  return { accepted: fresh.length, duplicated };
}

/** デモ用アカウントだけ、画面にコードを返す（仮デプロイ用。DEMO_EMAILS に列挙した宛先のみ） */
function devCodeFor(env: Env, email: string): boolean {
  if (!env.DEMO_EMAILS) return false;
  return env.DEMO_EMAILS.split(",").map((s) => s.trim().toLowerCase()).includes(email);
}

/**
 * そのアドレスにコードを届けられるか。デモ宛先か、メール送信の設定があるときだけ。
 * 送れないのに「送りました」と返すと、利用者はコードを待ち続ける（監査指摘）。
 * 画面のコード入力へ進ませないよう、行を作る前にここで止める。
 */
function canDeliverCode(env: Env, email: string): boolean {
  return (Boolean(env.RESEND_API_KEY) && Boolean(env.EMAIL_FROM?.trim())) || devCodeFor(env, email);
}

const MAIL_UNAVAILABLE = "いまメールを送れません。先生に連絡してください。";

// ── メール送信 ────────────────────────────────────────
const CODE_TTL_MS = 10 * 60_000;

function sixDigits(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return String(n).padStart(6, "0");
}

async function sendCodeMail(env: Env, email: string, code: string): Promise<boolean> {
  // 送信元は必ず設定値（EMAIL_FROM）を使う。未設定のまま別アドレスへ送らない。
  const from = env.EMAIL_FROM?.trim();
  if (!env.RESEND_API_KEY || !from) return false;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from,
      to: [email],
      subject: "ログインコード",
      text: `ログインコードは ${code} です。10分間・1回だけ有効です。\n心当たりがない場合は破棄してください。`,
    }),
  });
  return res.ok;
}

// ── Google ID トークン検証 ────────────────────────────
function b64urlToBytes(s: string): Uint8Array {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(pad + "=".repeat((4 - (pad.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function b64urlDecode(s: string): string {
  return new TextDecoder().decode(b64urlToBytes(s));
}

export interface IdTokenClaims {
  sub: string;
  email?: string;
  hd?: string;
  aud: string;
  iss: string;
  exp: number;
  iat: number;
  name?: string;
}

/** RS256 の ID トークンを JWKS で検証する */
export async function verifyGoogleIdToken(
  token: string,
  opts: { clientId: string; jwksUrl: string; allowedDomain?: string; now?: number },
): Promise<IdTokenClaims> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("トークンの形が不正です");
  const header = JSON.parse(b64urlDecode(parts[0])) as { alg?: string; kid?: string };
  if (header.alg !== "RS256" || !header.kid) throw new Error("署名方式が不正です");
  const payload = JSON.parse(b64urlDecode(parts[1])) as IdTokenClaims;

  const jwks = (await (await fetch(opts.jwksUrl)).json()) as { keys: Array<JsonWebKey & { kid: string }> };
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("署名鍵が見つかりません");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlToBytes(parts[2]).buffer as ArrayBuffer,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`).buffer as ArrayBuffer,
  );
  if (!ok) throw new Error("署名が不正です");

  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (payload.exp < now) throw new Error("トークンの期限が切れています");
  if (payload.iat > now + 300) throw new Error("発行時刻が不正です");
  if (payload.aud !== opts.clientId) throw new Error("aud が一致しません（受け取った aud: " + String(payload.aud) + "）");
  if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") throw new Error("iss が不正です");
  if (opts.allowedDomain && payload.hd !== opts.allowedDomain) throw new Error("学校ドメイン以外は使えません");
  if (!payload.sub) throw new Error("sub がありません");
  return payload;
}

/** 学校アカウント系のログイン成功レスポンス（セッション発行）を共通化する */
async function loginResponse(env: Env, req: Request, user: Record<string, unknown>): Promise<Response> {
  const deviceName = deviceNameFromUA(req.headers.get("user-agent"));
  const { cookie: c, csrf } = await createSession(env, req, String(user.id), deviceName);
  return json(
    {
      user: {
        id: user.id,
        name: user.name ?? "",
        nickname: user.nickname ?? null,
        grade: user.grade ?? null,
        klass: user.klass ?? null,
        role: user.role,
        status: user.status,
        rankOptIn: Number(user.rank_opt_in) === 1,
        emailMasked: null,
      },
      csrf,
    },
    200,
    { "set-cookie": c },
  );
}

// ── ルーティング ──────────────────────────────────────
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (!path.startsWith("/api/")) {
      return env.ASSETS ? env.ASSETS.fetch(req) : fail("not_found", "not found", 404);
    }

    try {
      return await route(req, env, path);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "unknown";
      return fail("server_error", `サーバーエラー: ${msg}`, 500);
    }
  },

  /**
   * 毎日の保管期間の削除（11.7）。wrangler.jsonc の triggers.crons から呼ばれる。
   * 学習記録は消さない（worker/retention.ts の番人を通す）。
   */
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    const plan = retentionPlan(Date.now());
    assertSafeTables(plan);
    const stmts = plan.map((r) => env.DB.prepare(r.sql));
    if (stmts.length) await env.DB.batch(stmts);
  },
};

/**
 * レート制限の数え方（9.2）。認証済みは利用者ID。
 * 認証前は、端末ごとの CSRF Cookie があればそれ（ゲストの識別子）で数える。
 * IP で数えるのはメール送信と仮登録だけ（学校の共有 IP で全員が止まらないように）。
 */
function bucketOf(req: Request, session: SessionUser | null | undefined): string {
  if (session) return `u:${session.user.id}`;
  const guest = cookie(req, csrfCookieName(req));
  if (guest) return `g:${guest}`;
  return `ip:${req.headers.get("cf-connecting-ip") ?? "local"}`;
}

/**
 * 設計書 9.2 / T-S1: 利用者IDは認証情報から取る。本文やクエリに他人の user_id を
 * 混ぜてきた要求は、黙って無視せず 403 で拒否する（取り違えに気づけるように）。
 */
async function foreignUser(req: Request, session: SessionUser | null): Promise<string | null> {
  const q = new URL(req.url).searchParams.get("user_id");
  if (q && session && q !== session.user.id) return q;
  if (req.method === "GET") return null;
  const ct = req.headers.get("content-type") ?? "";
  if (!ct.includes("application/json")) return null;
  const body = (await req.clone().json().catch(() => null)) as Record<string, unknown> | null;
  const b = body?.user_id;
  if (typeof b === "string" && session && b !== session.user.id) return b;
  return null;
}

async function route(req: Request, env: Env, path: string): Promise<Response> {
  const method = req.method.toUpperCase();
  const session = await currentSession(env, req);

  // 他人の利用者IDを指定してきた要求は拒否する（9.2 / T-S1）
  const foreign = await foreignUser(req, session);
  if (foreign) return fail("forbidden", "他の利用者のIDは指定できません", 403);

  // ── GET /api/health （監視用。認証なし・DBの疎通だけ見る。12.4）──
  // HEAD は Void が GET へ回すため、ここでも受ける（本文は付けない）
  if (path === "/api/health" && (method === "GET" || method === "HEAD")) {
    const started = Date.now();
    try {
      const row = await env.DB.prepare("SELECT count(*) AS books FROM books").first<{ books: number }>();
      const body = { ok: true, books: Number(row?.books ?? 0), ms: Date.now() - started };
      // HEAD は本文を返さない（同じヘッダだけ返す）
      if (method === "HEAD") {
        return new Response(null, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
      }
      return json(body);
    } catch (e) {
      return fail("db_error", (e as Error).message, 503);
    }
  }

  // ── POST /api/bootstrap ──
  if (path === "/api/bootstrap" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    // 9.1 の 1分10回は「利用者ごと」。認証前は端末ごとの Cookie で数え、
    // まだ Cookie が無い最初の1回は IP の上限を高く取る（学校の共有 IP で
    // 40台が同時に起動しても止めない。V5）。
    const guest = cookie(req, csrfCookieName(req));
    const bootBucket = session ? `bootstrap:u:${session.user.id}` : guest ? `bootstrap:g:${guest}` : null;
    if (bootBucket) {
      if (!(await rateLimit(env, bootBucket, 10, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    } else if (!(await rateLimit(env, `bootstrap:ip:${req.headers.get("cf-connecting-ip") ?? "local"}`, 300, 60))) {
      return fail("rate_limited", "回数が多すぎます", 429);
    }
    let guestCsrf = cookie(req, csrfCookieName(req));
    const headers: Record<string, string> = {};
    if (!guestCsrf) {
      guestCsrf = uuid();
      headers["set-cookie"] = setCookie(req, csrfCookieName(req), guestCsrf, { httpOnly: false, maxAge: 90 * 86400 });
    }
    // 自作テスト（kind=my）は公開範囲があるので、ここでは配らない（/api/my-tests でログイン者だけに返す）
    // かつて subject='my' で取り込まれた学校教材（公共など）は自作テストではないので、
    // 読み出し時に 'other' へ補正して「自作テスト」に混ざらないようにする。
    const books = await env.DB.prepare(
      "SELECT id, CASE WHEN subject = 'my' AND kind <> 'my' THEN 'other' ELSE subject END AS subject, title, version, note, item_count, choice_count FROM books WHERE kind <> 'my' ORDER BY subject, title",
    ).all();
    // 同じ本文は新しい1件だけにまとめる（過去の重複した通知を画面に出さない）
    const notices = await env.DB.prepare(
      `SELECT id, body, title, importance, author, created_at,
              CASE WHEN ? IS NOT NULL AND EXISTS (SELECT 1 FROM notice_reads r WHERE r.user_id = ? AND r.notice_id = n.id) THEN 1 ELSE 0 END AS is_read
         FROM notices n
        WHERE NOT EXISTS (
          SELECT 1 FROM notices m WHERE m.body = n.body AND m.created_at > n.created_at
        )
        ORDER BY (importance = 'important') DESC, created_at DESC LIMIT ?`,
    )
      .bind(session?.user.id ?? null, session?.user.id ?? null, session?.user.role === "teacher" || session?.user.role === "admin" ? 50 : 10)
      .all();
    let account: Record<string, unknown> | null = null;
    if (session) {
      const a = await env.DB.prepare("SELECT terms_version, terms_at, research_consent, consent_at, school_no FROM users WHERE id = ?")
        .bind(session.user.id)
        .first<Record<string, unknown>>();
      account = {
        termsVersion: a?.terms_version ?? null,
        termsAt: a?.terms_at ?? null,
        researchConsent: Number(a?.research_consent) === 1,
        consentAt: a?.consent_at ?? null,
        termsCurrent: TERMS_VERSION,
      };
    }
    let progress: Array<{ k: string; v: Array<number | string | null> }> = [];
    let daily: Array<Record<string, unknown>> = [];
    let devices: unknown[] = [];
    if (session) {
      // 1回の応答は1MB以下にする。全項目×2方向をそのまま返すと最悪0.98MBになるので、
      // まだ一度も解いていない行（asked=0）は返さない。端末側の既定値と同じなので情報は落ちない。
      const rows = await env.DB.prepare(
        "SELECT item_id, dir, asked, correct, err, last_asked, last_wrong, last_ok_day, ok_days, ms_ema, streak, level, err_seed FROM item_state WHERE user_id = ? AND asked > 0",
      )
        .bind(session.user.id)
        .all<Record<string, unknown>>();
      // キー名を繰り返さず配列で返す（同じ形の行が数千件並ぶので、名前の分だけ膨らむ）
      progress = rows.results.map((r) => {
        const [bookId, itemId] = String(r.item_id).split(":");
        return {
          k: `${bookId}|${itemId ?? ""}|${String(r.dir)}`,
          v: [
            r.asked,
            r.correct,
            r.err,
            r.last_asked,
            r.last_wrong,
            r.last_ok_day,
            r.ok_days,
            r.ms_ema,
            r.streak,
            r.level,
            r.err_seed,
          ] as Array<number | string | null>,
        };
      });
      // 日次の記録（8.2 R2）。直近60日を返し、端末側の記録と合わせて表示する。
      const dl = await env.DB.prepare(
        "SELECT date, cnt_self, cnt_choice, cnt_typed, cnt_ranked, discarded, sum_ms, study_sec FROM daily_log WHERE user_id = ? AND date >= date('now','-60 day') ORDER BY date",
      )
        .bind(session.user.id)
        .all<Record<string, unknown>>();
      daily = dl.results.map((r) => ({
        date: r.date,
        cntSelf: r.cnt_self,
        cntChoice: r.cnt_choice,
        cntTyped: r.cnt_typed,
        cntRanked: r.cnt_ranked,
        discarded: r.discarded,
        sumMs: r.sum_ms,
        studySec: r.study_sec,
      }));
      const dev = await env.DB.prepare(
        "SELECT id, device_name, created_at, last_seen_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC",
      )
        .bind(session.user.id)
        .all<Record<string, unknown>>();
      devices = dev.results.map((d) => ({
        id: d.id,
        // 以前の端末は UA の生文字列が入っているので、表示時に短い名前に直す
        deviceName: deviceNameFromUA(String(d.device_name ?? "")),
        createdAt: d.created_at,
        lastSeenAt: d.last_seen_at,
        current: d.id === session.sessionId,
      }));
    }
    return json(
      {
        user: session?.user ?? null,
        settings: { typedEnabledDefault: true },
        books: books.results.map((b: Record<string, unknown>) => ({
          id: b.id,
          subject: b.subject,
          title: b.title,
          version: b.version,
          itemCount: b.item_count,
          note: b.note ?? undefined,
          choiceCount: parseChoiceCount(b.choice_count),
        })),
        notices: notices.results.map(noticeOut),
        account,
        devices,
        progress,
        daily,
        serverTime: Date.now(),
        csrf: session?.csrf ?? guestCsrf,
      },
      200,
      headers,
    );
  }

  // ── GET /api/books/:id ──
  if (path.startsWith("/api/books/") && method === "GET") {
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (!(await rateLimit(env, `book:${bucketOf(req, session)}`, 20, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    const id = decodeURIComponent(path.slice("/api/books/".length));
    const book = await env.DB.prepare("SELECT id, subject, kind, title, version, note, owner_id, scope, scope_target, choice_count FROM books WHERE id = ?").bind(id).first();
    if (!book) return fail("not_found", "教材が見つかりません", 404);
    // 自作テストは公開範囲（自分・クラス・学年）とゲスト除外をここでも守る
    if (book.kind === "my" && !canViewMyTest(session.user, book)) return fail("not_found", "教材が見つかりません", 404);
    const items = await env.DB.prepare("SELECT id, no, prompt, answer, group_no, pos, distractors, example, gen, reading, sentence, choices, explanation FROM items WHERE book_id = ? ORDER BY no").bind(id).all();
    return json({
      version: book.version,
      book: {
        id: book.id,
        subject: book.kind !== "my" && book.subject === "my" ? "other" : book.subject,
        kind: book.kind,
        title: book.title,
        version: book.version,
        note: book.note ?? undefined,
        choiceCount: parseChoiceCount(book.choice_count),
        items: items.results.map((r: Record<string, unknown>) => ({
          no: r.no,
          uid: r.no === null ? String(r.id).slice(id.length + 1) : undefined,
          groupNo: r.group_no === null ? undefined : Number(r.group_no),
          pos: r.pos ?? undefined,
          prompt: r.prompt,
          answer: r.answer,
          distractors: r.distractors ? JSON.parse(String(r.distractors)) : undefined,
          choices: r.choices ? JSON.parse(String(r.choices)) : undefined,
          explanation: r.explanation ?? undefined,
          example: r.example ?? undefined,
          reading: r.reading ?? undefined,
          sentence: r.sentence ?? undefined,
          gen: r.gen ?? undefined,
        })),
      },
    });
  }

  // ── /api/my-tests（自作テストの作成・共有。設計書 6.5 / 8.2）──
  if (path === "/api/my-tests" || path.startsWith("/api/my-tests/")) {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (session.user.role === "guest") return fail("forbidden", "ゲストは共有テストを利用できません", 403);
    if (method !== "GET" && method !== "POST" && method !== "PUT" && method !== "DELETE") {
      return fail("not_found", "エンドポイントがありません", 404);
    }
    if (method !== "GET") {
      if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
      if (!(await rateLimit(env, `mytests-write:${session.user.id}`, 20, 60))) return fail("rate_limited", "保存の回数が多すぎます。少し待ってください", 429);
    } else if (!(await rateLimit(env, `mytests-read:${session.user.id}`, 120, 60))) {
      return fail("rate_limited", "回数が多すぎます", 429);
    }

    // ── GET /api/my-tests 一覧（自分の分＋公開範囲内の共有分。作成者はニックネームのみ）──
    if (path === "/api/my-tests" && method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT b.id, b.title, b.emoji, b.hand, b.scope, b.scope_target, b.owner_id, b.item_count, b.created_at, b.updated_at, u.nickname AS author, u.grade AS owner_grade,
                CASE WHEN b.owner_id = ? THEN 1 ELSE 0 END AS mine
           FROM books b JOIN users u ON u.id = b.owner_id
          WHERE b.kind = 'my' AND u.role <> 'guest'
            AND (b.owner_id = ? OR b.scope IN ('class', 'grade'))
          ORDER BY mine DESC, COALESCE(b.created_at, '') DESC, b.title`,
      )
        .bind(session.user.id, session.user.id)
        .all<Record<string, unknown>>();
      // 組・学年の表記ゆれ（"3-1" と "1" 等）は canViewMyTest と同じ正規化で判定する
      const visible = rows.results.filter((row) => canViewMyTest(session.user, row));
      return json({ tests: visible.map(myTestMetaOut) });
    }

    // ── GET /api/my-tests/:id 詳細（問題を含む）──
    if (method === "GET") {
      const id = decodeURIComponent(path.slice("/api/my-tests/".length));
      const row = await env.DB.prepare(
        `SELECT b.id, b.title, b.emoji, b.hand, b.scope, b.scope_target, b.owner_id, b.item_count, b.created_at, b.updated_at, u.nickname AS author, u.grade AS owner_grade,
                CASE WHEN b.owner_id = ? THEN 1 ELSE 0 END AS mine
           FROM books b JOIN users u ON u.id = b.owner_id
          WHERE b.id = ? AND b.kind = 'my' AND u.role <> 'guest'`,
      )
        .bind(session.user.id, id)
        .first<Record<string, unknown>>();
      if (!row || !canViewMyTest(session.user, row)) return fail("not_found", "自作テストが見つかりません", 404);
      const items = await env.DB.prepare("SELECT no, prompt, answer, example FROM items WHERE book_id = ? ORDER BY no").bind(id).all<Record<string, unknown>>();
      return json({
        test: {
          ...myTestMetaOut(row),
          items: items.results.map((it, i) => ({
            no: Number(it.no ?? i + 1),
            prompt: String(it.prompt),
            answer: String(it.answer),
            ...(it.example ? { example: String(it.example) } : {}),
          })),
        },
      });
    }

    // ここから先は作成・更新・削除。対象は自分の自作テストだけ
    if (path === "/api/my-tests" && method === "POST") {
      const len = Number(req.headers.get("content-length") ?? 0);
      if (len > MAX_BODY) return fail("too_large", "送信が大きすぎます", 413);
      const v = parseMyTestInput(await req.json().catch(() => null));
      if (!v.ok) return fail("invalid", v.message, 400);
      const input = v.value;
      const target = scopeTargetFor(input.scope, session.user);
      if (!target.ok) return fail("scope_unavailable", target.message, 400);

      const mineRows = await env.DB.prepare("SELECT id, emoji FROM books WHERE kind = 'my' AND owner_id = ?")
        .bind(session.user.id)
        .all<{ id: string; emoji: string | null }>();
      if (mineRows.results.length >= 30) return fail("limit", "自作テストは30件までです", 400);
      const emojiKey = emojiKeyOf(input.emoji);
      const dup = input.emoji ? mineRows.results.find((r) => emojiKeyOf(String(r.emoji ?? "")) === emojiKey) : undefined;
      if (dup) return fail("emoji_in_use", `${input.emoji} は別の自作テストで使っています。別の絵文字を選んでください`, 409);

      const id = `my-${uuid()}`;
      const now = nowISO();
      await env.DB.prepare(
        `INSERT INTO books (id, subject, kind, title, version, owner_id, scope, scope_target, note, item_count, emoji, hand, created_at, updated_at)
         VALUES (?, 'my', 'my', ?, 1, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
      )
        .bind(id, input.title, session.user.id, input.scope, target.target, input.items.length, input.emoji, input.hand ? 1 : 0, now, now)
        .run();
      const stmts = input.items.map((it, i) =>
        env.DB.prepare("INSERT INTO items (id, book_id, no, prompt, answer, example) VALUES (?,?,?,?,?,?)").bind(
          `${id}:${i + 1}`,
          id,
          i + 1,
          it.prompt,
          it.answer,
          it.example ?? null,
        ),
      );
      for (const part of chunk(stmts, 40)) await env.DB.batch(part);
      return json({
        test: {
          id,
          title: input.title,
          emoji: input.emoji,
          hand: input.hand,
          itemCount: input.items.length,
          scope: input.scope,
          author: authorOf(session.user.nickname),
          mine: true,
          createdAt: now,
          updatedAt: now,
          items: input.items.map((it, i) => ({ no: i + 1, ...it })),
        },
      });
    }

    const id = decodeURIComponent(path.slice("/api/my-tests/".length));
    if (!id) return fail("not_found", "自作テストが見つかりません", 404);
    const owned = await env.DB.prepare("SELECT id, owner_id, emoji FROM books WHERE id = ? AND kind = 'my'")
      .bind(id)
      .first<{ id: string; owner_id: string | null; emoji: string | null }>();
    if (!owned || owned.owner_id !== session.user.id) return fail("not_found", "自作テストが見つかりません", 404);

    if (method === "PUT") {
      const len = Number(req.headers.get("content-length") ?? 0);
      if (len > MAX_BODY) return fail("too_large", "送信が大きすぎます", 413);
      const v = parseMyTestInput(await req.json().catch(() => null));
      if (!v.ok) return fail("invalid", v.message, 400);
      const input = v.value;
      const target = scopeTargetFor(input.scope, session.user);
      if (!target.ok) return fail("scope_unavailable", target.message, 400);
      const mineRows = await env.DB.prepare("SELECT id, emoji FROM books WHERE kind = 'my' AND owner_id = ? AND id <> ?")
        .bind(session.user.id, id)
        .all<{ id: string; emoji: string | null }>();
      const emojiKey = emojiKeyOf(input.emoji);
      const dup = input.emoji ? mineRows.results.find((r) => emojiKeyOf(String(r.emoji ?? "")) === emojiKey) : undefined;
      if (dup) return fail("emoji_in_use", `${input.emoji} は別の自作テストで使っています。別の絵文字を選んでください`, 409);
      const now = nowISO();
      await env.DB.prepare(
        `UPDATE books SET title=?, emoji=?, hand=?, scope=?, scope_target=?, item_count=?, version=version+1, updated_at=? WHERE id=? AND owner_id=?`,
      )
        .bind(input.title, input.emoji, input.hand ? 1 : 0, input.scope, target.target, input.items.length, now, id, session.user.id)
        .run();
      await env.DB.prepare("DELETE FROM items WHERE book_id = ?").bind(id).run();
      const stmts = input.items.map((it, i) =>
        env.DB.prepare("INSERT INTO items (id, book_id, no, prompt, answer, example) VALUES (?,?,?,?,?,?)").bind(
          `${id}:${i + 1}`,
          id,
          i + 1,
          it.prompt,
          it.answer,
          it.example ?? null,
        ),
      );
      for (const part of chunk(stmts, 40)) await env.DB.batch(part);
      const created = await env.DB.prepare("SELECT created_at FROM books WHERE id = ?").bind(id).first<{ created_at: string | null }>();
      return json({
        test: {
          id,
          title: input.title,
          emoji: input.emoji,
          hand: input.hand,
          itemCount: input.items.length,
          scope: input.scope,
          author: authorOf(session.user.nickname),
          mine: true,
          createdAt: created?.created_at ?? now,
          updatedAt: now,
          items: input.items.map((it, i) => ({ no: i + 1, ...it })),
        },
      });
    }

    if (method === "DELETE") {
      await env.DB.prepare("DELETE FROM items WHERE book_id = ?").bind(id).run();
      await env.DB.prepare("DELETE FROM books WHERE id = ? AND owner_id = ?").bind(id, session.user.id).run();
      return json({ deleted: true });
    }
    return fail("not_found", "エンドポイントがありません", 404);
  }

  // ── POST /api/sync ──
  if (path === "/api/sync" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX_BODY) return fail("too_large", "送信が大きすぎます", 413);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (!(await rateLimit(env, `sync:${session.user.id}`, 30, 60))) return fail("rate_limited", "送信が多すぎます。少し待ってください", 429);
    const body = await req.json().catch(() => null);
    const v = validateEvents(body);
    if (!v.ok) return fail("invalid", v.message, 400);
    const events = v.value as EventRow[];
    // 空の送信は何も書かずに成功を返す（D1 の batch に空配列を渡すとエラーになる）
    if (events.length === 0) return json({ accepted: 0, duplicated: 0 });
    // 自分の項目か（教材に存在するか）を1件ずつ確認せず、冊ごとにまとめて引く
    // 項目番号があるものは番号、番号なし（uid 取込）は item id の bookId より後ろ（＝uid）で照合する
    const validItems = new Map<string, Set<string>>();
    for (const part of chunk([...new Set(events.map((e) => e.bookId))], 10)) {
      // 自作テスト（books.kind='my'）の解答は端末内だけ。ランキング・集計・研究用データに入れない（6.5）
      const rows = await env.DB.prepare(
        `SELECT i.book_id, i.no, i.id FROM items i JOIN books b ON b.id = i.book_id
          WHERE i.book_id IN (${part.map(() => "?").join(",")}) AND b.kind <> 'my'`,
      )
        .bind(...part)
        .all<{ book_id: string; no: number | null; id: string }>();
      for (const r of rows.results) {
        const bookId = String(r.book_id);
        const key = r.no === null || r.no === undefined ? String(r.id).slice(bookId.length + 1) : String(r.no);
        const set = validItems.get(bookId) ?? new Set<string>();
        set.add(key);
        validItems.set(bookId, set);
      }
    }
    for (const ev of events) {
      if (!validItems.get(ev.bookId)?.has(String(ev.itemId))) return fail("unknown_item", `教材にない項目です: ${ev.bookId}/${ev.itemId}`, 400);
    }
    const result = await applyEvents(env, session.user.id, events);
    return json(result);
  }

  // ── GET /api/progress ──
  if (path === "/api/progress" && method === "GET") {
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (!(await rateLimit(env, `progress:${bucketOf(req, session)}`, 20, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    // R1: 自分の学習状態の要約。苦手（err>0）と、直近に解いた項目を返す。
    // bootstrap と同じ形（bookId / itemId / dir / state）にして、端末側でそのまま使えるようにする。
    const [weakRows, recentRows] = await Promise.all([
      env.DB.prepare(
        `SELECT item_id, dir, asked, correct, err, last_asked, last_wrong, last_ok_day, ok_days, ms_ema, streak, level, err_seed
           FROM item_state WHERE user_id = ? AND err > 0 ORDER BY err DESC, last_wrong DESC LIMIT 100`,
      )
        .bind(session.user.id)
        .all<StateRow & { item_id: string; dir: string }>(),
      env.DB.prepare(
        `SELECT item_id, dir, asked, correct, err, last_asked, last_wrong, last_ok_day, ok_days, ms_ema, streak, level, err_seed
           FROM item_state WHERE user_id = ? ORDER BY last_asked DESC LIMIT 200`,
      )
        .bind(session.user.id)
        .all<StateRow & { item_id: string; dir: string }>(),
    ]);
    const toEntry = (r: StateRow & { item_id: string; dir: string }) => ({
      bookId: String(r.item_id).split(":")[0],
      itemId: String(r.item_id).split(":")[1] ?? String(r.item_id),
      dir: String(r.dir),
      state: rowToState(r),
    });
    return json({
      entries: recentRows.results.map(toEntry),
      weak: weakRows.results.map((r) => ({
        bookId: String(r.item_id).split(":")[0],
        itemId: String(r.item_id).split(":")[1] ?? String(r.item_id),
        dir: r.dir,
        err: r.err,
      })),
    });
  }

  // ── DELETE /api/progress ──
  // 自分の学習履歴（進捗と苦手）をリセットする。端末側だけ消しても bootstrap で
  // サーバの進捗が戻ってしまうため、サーバの item_state も消す。
  if (path === "/api/progress" && method === "DELETE") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (!(await rateLimit(env, `progress:${bucketOf(req, session)}`, 20, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    const res = await env.DB.prepare("DELETE FROM item_state WHERE user_id = ?").bind(session.user.id).run();
    return json({ reset: true, deleted: Number(res.meta?.changes ?? 0) });
  }

  // ── POST /api/auth/email/start ──
  if (path === "/api/auth/email/start" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    const body = (await req.json().catch(() => null)) as { email?: string } | null;
    const email = (body?.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return fail("invalid_email", "メールアドレスの形が正しくありません", 400);
    const ip = req.headers.get("cf-connecting-ip") ?? "local";
    if (!(await rateLimit(env, `mail:ip:${ip}`, 20, 3600))) return fail("rate_limited", "送信が多すぎます。時間をおいてください", 429);
    if (!(await rateLimit(env, `mail:addr:${email}`, 3, 3600))) return fail("rate_limited", "送信が多すぎます。時間をおいてください", 429);
    if (!canDeliverCode(env, email)) return fail("mail_unavailable", MAIL_UNAVAILABLE, 503);

    const hash = await sha256(email);
    const auth = await env.DB.prepare("SELECT id, user_id, status FROM email_auth WHERE email_hash = ?").bind(hash).first<{ id: string; user_id: string; status: string }>();
    const code = sixDigits();
    // 登録の有無を応答で分けない
    if (auth) {
      await env.DB.prepare("UPDATE email_auth SET code_hash=?, expires_at=?, attempts=0, last_sent_at=? WHERE id=?")
        .bind(await sha256(code), new Date(Date.now() + CODE_TTL_MS).toISOString(), nowISO(), auth.id)
        .run();
      // デモ用（開発のみ）はコードを返す。本番はメールを送れないなら「送った」と言わない
      if (devCodeFor(env, email)) return json({ sent: true, message: "コードを送りました", devCode: code });
      if (!(await sendCodeMail(env, email, code))) {
        return fail("mail_unavailable", MAIL_UNAVAILABLE, 503);
      }
      return json({ sent: true, message: "コードを送りました" });
    }
    // 未登録でも同じ文面。仮ユーザーは作らない（claim 経由のみ）
    return json({ sent: true, message: "コードを送りました" });
  }

  // ── POST /api/auth/email/verify ──
  if (path === "/api/auth/email/verify" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    const body = (await req.json().catch(() => null)) as { email?: string; code?: string } | null;
    const email = (body?.email ?? "").trim().toLowerCase();
    const code = (body?.code ?? "").trim();
    if (!/^\d{6}$/.test(code)) return fail("invalid_code", "コードは6桁の数字です", 400);
    const ip = req.headers.get("cf-connecting-ip") ?? "local";
    if (!(await rateLimit(env, `verify:ip:${ip}`, 30, 600))) return fail("rate_limited", "試行が多すぎます", 429);
    const hash = await sha256(email);
    const auth = await env.DB.prepare("SELECT id, user_id, code_hash, expires_at, attempts FROM email_auth WHERE email_hash = ?").bind(hash).first<Record<string, unknown>>();
    if (!auth) return fail("invalid_code", "コードが正しくないか、期限が切れています", 400);
    if (Date.parse(String(auth.expires_at)) < Date.now()) return fail("expired", "コードの期限が切れています", 400);
    if (Number(auth.attempts) >= 5) return fail("too_many", "試行回数の上限です。コードを取り直してください", 429);
    const inc = await env.DB.prepare("UPDATE email_auth SET attempts = attempts + 1 WHERE id = ? AND attempts < 5").bind(auth.id).run();
    if (!inc.meta.changes) return fail("too_many", "試行回数の上限です", 429);
    if ((await sha256(code)) !== auth.code_hash) return fail("invalid_code", "コードが正しくないか、期限が切れています", 400);

    await env.DB.prepare("UPDATE email_auth SET code_hash=NULL, expires_at=NULL, status='verified' WHERE id=?").bind(auth.id).run();
    // 仮アカウントは「仮」のまま（10.3）。Chromebook で「自分です」を選ぶまで
    // ランキングとクラス集計には入れない。統合時に本人の記録へ合算する。
    const u = await env.DB.prepare("SELECT id, name, nickname, grade, klass, role, status, rank_opt_in FROM users WHERE id=?").bind(auth.user_id).first<Record<string, unknown>>();
    const deviceName = deviceNameFromUA(req.headers.get("user-agent"));
    const { cookie: c, csrf } = await createSession(env, req, String(auth.user_id), deviceName);
    return json(
      {
        user: {
          id: u!.id,
          name: u!.name ?? "",
          nickname: u!.nickname ?? null,
          grade: u!.grade ?? null,
          klass: u!.klass ?? null,
          role: u!.role,
          status: u!.status,
          rankOptIn: Number(u!.rank_opt_in) === 1,
          emailMasked: maskEmail(email),
        },
        csrf,
        isNew: false,
      },
      200,
      { "set-cookie": [c, setCookie(req, csrfCookieName(req), csrf, { httpOnly: false, maxAge: 90 * 86400 })] },
    );
  }

  // ── POST /api/auth/claim/start ──
  if (path === "/api/auth/claim/start" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    const body = (await req.json().catch(() => null)) as { grade?: string; klass?: string; schoolNo?: string; familyName?: string; email?: string } | null;
    const email = (body?.email ?? "").trim().toLowerCase();
    const grade = (body?.grade ?? "").trim();
    const klass = (body?.klass ?? "").trim();
    const schoolNo = (body?.schoolNo ?? "").trim();
    const familyName = (body?.familyName ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("invalid_email", "メールアドレスの形が正しくありません", 400);
    if (!grade || !klass || !schoolNo || schoolNo.length > 32) return fail("invalid_student", "学年・組・出席番号を入力してください", 400);
    if (!familyName || familyName.length > 40) return fail("invalid_name", "姓を入力してください", 400);
    const ip = req.headers.get("cf-connecting-ip") ?? "local";
    if (!(await rateLimit(env, `claim:ip:${ip}`, 10, 3600))) return fail("rate_limited", "試行が多すぎます。時間をおいてください", 429);
    if (!(await rateLimit(env, `claim:school-no:${schoolNo}`, 5, 86400))) return fail("rate_limited", "試行が多すぎます。時間をおいてください", 429);
    // 送れないメールで仮ユーザーを作ると、コードが来ないまま「登録済み」だけ残る。
    // 行を作る前に止める（監査指摘）。
    if (!canDeliverCode(env, email)) return fail("mail_unavailable", MAIL_UNAVAILABLE, 503);
    const hash = await sha256(email);
    const exists = await env.DB.prepare("SELECT 1 FROM email_auth WHERE email_hash=?").bind(hash).first();
    if (exists) return fail("already_registered", "このメールは登録済みです。「登録済みの方」からログインしてください", 409);

    // 名簿は 組="3-1"、学籍番号="24041"（5桁）や "109"（学年通し）のような表記があり得る。
    // 入力（学年=3・組=1 や 組=3-1、学籍番号=24041 や 9 や 109）をそろえて照合する。
    // 生徒に加えて教員・管理者ロールの実在アカウントも名簿に含める（生徒に管理者権限を付けた行があるため）。
    const rosterRows = await env.DB.prepare(
      "SELECT id, school_no, grade, klass, name, role FROM users WHERE status='active' AND role IN ('student','teacher','admin') LIMIT 5000",
    ).all<{ id: string; school_no: string | null; grade: string | null; klass: string | null; name: string | null; role: string }>();
    // 名簿に出席番号の列は無いので、学年・組ごとに学籍番号順で並べた位置を出席番号として扱う。
    // 学籍番号（5桁）そのものでも照合できる（どちらで入力してもよい）。
    const attendance = attendanceNumbers(rosterRows.results);
    const input = { grade, klass, schoolNo, familyName };
    const matched = rosterRows.results.filter((r) =>
      matchesRosterIdentity(input, { schoolNo: r.school_no, grade: r.grade, klass: r.klass, name: r.name }, attendance.get(r.id)),
    );
    const normNo = (v: string | null | undefined) => (v ?? "").normalize("NFKC").replace(/\s+/g, "").toUpperCase();
    const exact = matched.filter((r) => normNo(r.school_no) === normNo(schoolNo) || attendance.get(r.id) === normNo(schoolNo));
    const roster = matched.length === 1 ? matched[0] : exact.length === 1 ? exact[0] : undefined;
    if (!roster) {
      return fail("roster_mismatch", "学年・組・出席番号・姓を名簿と照合できませんでした。入力内容を確認してください", 403);
    }
    // 照合できても「仮」のまま作る。Chromebook で本人が選ぶまで記録を統合しない（10.3）。
    const userId = uuid();
    const name = familyName;
    // 組は 1〜4 の番号で保存する（名簿が "3-1" 形式でも組番号だけにする）。
    const rosterGrade = normalizeGrade(roster.grade) ?? roster.grade;
    const rosterClass = classNumber(roster.klass, rosterGrade) ?? roster.klass;
    // 名簿で管理者・教員ロールの本人に一致したなら、仮の間もそのロールで扱う。
    // そうしないと、3年1組の管理者本人が個人端末から仮登録したとき管理画面に入れない。
    const provisionalRole = roster.role === "admin" || roster.role === "teacher" ? roster.role : "student";
    await env.DB.prepare("INSERT INTO users (id, status, grade, klass, name, role, rank_opt_in) VALUES (?,?,?,?,?,?,0)")
      .bind(userId, "provisional", rosterGrade, rosterClass, name, provisionalRole)
      .run();
    const code = sixDigits();
    await env.DB.prepare("INSERT INTO email_auth (id, user_id, email_enc, email_hash, status, code_hash, expires_at, last_sent_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(uuid(), userId, maskEmail(email), hash, "pending", await sha256(code), new Date(Date.now() + CODE_TTL_MS).toISOString(), nowISO())
      .run();
    // デモ宛先（ローカル開発のみ）は送信せずにコードを返す。email/start と同じ扱い。
    if (devCodeFor(env, email)) return json({ sent: true, devCode: code });
    if (!(await sendCodeMail(env, email, code))) {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM email_auth WHERE user_id=?").bind(userId),
        env.DB.prepare("DELETE FROM users WHERE id=? AND status='provisional'").bind(userId),
      ]);
      return fail("mail_unavailable", MAIL_UNAVAILABLE, 503);
    }
    return json({ sent: true });
  }

  // ── POST /api/auth/school ──
  if (path === "/api/auth/school" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    const body = (await req.json().catch(() => null)) as { idToken?: string } | null;
    const bearerToken = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    const idToken = bearerToken ?? body?.idToken;
    if (!idToken) return fail("invalid", "IDトークンがありません", 400);
    if (!env.GOOGLE_CLIENT_ID) return fail("not_configured", "学校アカウントの検証が未設定です", 503);
    let claims: IdTokenClaims;
    try {
      claims = await verifyGoogleIdToken(idToken, {
        clientId: env.GOOGLE_CLIENT_ID,
        jwksUrl: env.GOOGLE_JWKS_URL ?? "https://www.googleapis.com/oauth2/v3/certs",
        allowedDomain: env.SCHOOL_DOMAIN,
      });
    } catch (e) {
      return fail("invalid_token", (e as Error).message, 401);
    }
    const bySub = await env.DB.prepare("SELECT id, name, nickname, grade, klass, role, status, rank_opt_in FROM users WHERE google_sub=?").bind(claims.sub).first<Record<string, unknown>>();
    let user = bySub;
    if (!user && claims.email) {
      // 10.1: 初回は名簿のメールで照合し、以後は不変の sub（google_sub）で紐づける。
      // 名簿のメールはハッシュだけを保存している（11.1 の最小化）。
      const emailHash = await sha256(claims.email.toLowerCase());
      const byRoster = await env.DB.prepare(
        "SELECT id, google_sub FROM users WHERE school_email_hash=? AND status='active' LIMIT 1",
      )
        .bind(emailHash)
        .first<{ id: string; google_sub: string | null }>();
      if (byRoster) {
        const decision = decideRosterLink(byRoster.google_sub, claims.sub);
        if (decision.action === "conflict") {
          // 別の sub が既に紐づいている名簿行は、勝手に上書きしない（なりすまし防止）
          return fail("already_linked", "この名簿は別の学校アカウントに紐づいています。先生に確認してください", 409);
        }
        if (decision.action === "link") {
          await env.DB.prepare("UPDATE users SET google_sub=? WHERE id=?").bind(claims.sub, byRoster.id).run();
        }
        user = await env.DB.prepare("SELECT id, name, nickname, grade, klass, role, status, rank_opt_in FROM users WHERE google_sub=?")
          .bind(claims.sub)
          .first<Record<string, unknown>>();
      }
    }
    if (!user && claims.email) {
      // 個人メールの登録（A5）と一致すれば本人とみなす。ただし仮アカウント
      // （status='provisional'）は自動で統合しない。Chromebook で「自分です」を
      // 選ぶまで待つ（10.3）。
      const byEmail = await env.DB.prepare(
        "SELECT u.id FROM users u JOIN email_auth e ON e.user_id = u.id WHERE e.email_hash=? AND u.status='active' LIMIT 1",
      )
        .bind(await sha256(claims.email.toLowerCase()))
        .first<{ id: string }>();
      if (byEmail) {
        await env.DB.prepare("UPDATE users SET google_sub=?, status='active' WHERE id=?").bind(claims.sub, byEmail.id).run();
      }
      user = await env.DB.prepare("SELECT id, name, nickname, grade, klass, role, status, rank_opt_in FROM users WHERE google_sub=?").bind(claims.sub).first<Record<string, unknown>>();
    }
    if (!user) return fail("not_in_roster", "名簿に見つかりません。先生に確認してください", 403);
    return loginResponse(env, req, user);
  }

  // ── POST /api/auth/gas （GAS が「実行ユーザー=自分」で中継する学校ログイン）──
  // 利用者ごとの OAuth 同意・未確認アプリ警告を出さずに済ませるため、GAS は
  // Session.getActiveUser().getEmail() を共有秘密付きで Worker に渡す。
  // ブラウザーからは直接呼べない（GAS のスクリプトプロパティにある秘密が必要）。
  if (path === "/api/auth/gas" && method === "POST") {
    if (!env.GAS_BRIDGE_SECRET) return fail("not_configured", "学校アカウント連携が未設定です", 503);
    const provided = req.headers.get("x-gas-secret") ?? "";
    if (!provided || !(await secretsEqual(provided, env.GAS_BRIDGE_SECRET))) {
      return fail("forbidden", "認証情報が正しくありません", 403);
    }
    const body = (await req.json().catch(() => null)) as { email?: unknown } | null;
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const domain = (env.SCHOOL_DOMAIN ?? "cgedu.cabinet-cbc.ed.jp").toLowerCase();
    if (!email || !/^[^@\s]+@[^@\s]+$/.test(email) || !email.endsWith("@" + domain)) {
      return fail("invalid_email", "学校ドメイン以外は使えません", 403);
    }
    if (!(await rateLimit(env, `gas:${email}`, 30, 3600))) {
      return fail("rate_limited", "試行が多すぎます。時間をおいてください", 429);
    }
    const user = await env.DB.prepare(
      "SELECT id, name, nickname, grade, klass, role, status, rank_opt_in FROM users WHERE school_email_hash=? AND status='active' LIMIT 1",
    )
      .bind(await sha256(email))
      .first<Record<string, unknown>>();
    if (!user) return fail("not_in_roster", "名簿に見つかりません。先生に確認してください", 403);
    return loginResponse(env, req, user);
  }

  // ── POST /api/auth/link/register （Chromebookから個人メールを登録: A5）──
  if (path === "/api/auth/link/register" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!session) return fail("auth_required", "学校アカウントでログインしてください", 401);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    // 仮アカウントのまま個人メールを登録すると、確認待ちのメールで claims 一覧から消え、
    // Chromebook 側の「自分です」も選べなくなる。画面と同じく仮アカウントは拒否する。
    if (session.user.status !== "active") {
      return fail("provisional", "仮アカウントでは個人メールを登録できません。学校のChromebookで「自分です」を選んでから登録してください", 403);
    }
    if (!(await rateLimit(env, `link:${session.user.id}`, 5, 86400))) return fail("rate_limited", "登録の回数が上限です", 429);
    const body = (await req.json().catch(() => null)) as { email?: string; email2?: string } | null;
    const email = (body?.email ?? "").trim().toLowerCase();
    const email2 = (body?.email2 ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("invalid_email", "メールアドレスの形が正しくありません", 400);
    if (email !== email2) return fail("mismatch", "メールアドレスが一致しません", 400);
    const hash = await sha256(email);
    const used = await env.DB.prepare("SELECT user_id FROM email_auth WHERE email_hash=?").bind(hash).first<{ user_id: string }>();
    if (used && used.user_id !== session.user.id) return fail("already_registered", "このメールは別のアカウントで使われています", 409);
    // Chromebookでは個人メールを開けないため、ここではコードを送らない（10.2）。
    const existing = await env.DB.prepare("SELECT id FROM email_auth WHERE user_id=?").bind(session.user.id).first<{ id: string }>();
    if (existing) {
      await env.DB.prepare("UPDATE email_auth SET email_enc=?, email_hash=?, status='pending', code_hash=NULL, expires_at=NULL, attempts=0, last_sent_at=NULL WHERE id=?")
        .bind(maskEmail(email), hash, existing.id)
        .run();
    } else {
      await env.DB.prepare("INSERT INTO email_auth (id, user_id, email_enc, email_hash, status) VALUES (?,?,?,?,?)")
        .bind(uuid(), session.user.id, maskEmail(email), hash, "pending")
        .run();
    }
    return json({ registered: true });
  }

  // ── GET /api/auth/claims （学校側: 本人宛ての仮アカウント一覧: A6）──
  if (path === "/api/auth/claims" && method === "GET") {
    if (!session) return fail("auth_required", "学校アカウントでログインしてください", 401);
    // 姓の前方一致で絞る。1文字一致（「佐」だけ）だと同学年の他人の仮アカウントまで
    // 見えてしまい、「違います」で他人の記録を消せてしまう。
    // 名簿はフルネーム、仮登録は姓だけなので、判定は claims.ts に1つだけ置く。
    const me = { grade: session.user.grade, klass: session.user.klass, name: session.user.name ?? null };
    // 名簿と仮登録で組の持ち方（"3-1" / "1"）が違うことがあるので、学年・組の比較は
    // SQL ではなく canTouchClaim（claims.ts）に任せる。
    // 同学年の仮アカウントだけを先に絞る（全体で200件に切ると古い仮が一覧から消える）
    const myGrade = normalizeGrade(session.user.grade);
    const rows = myGrade
      ? await env.DB.prepare(
          `SELECT u.id, u.grade, u.klass, u.name, e.email_enc
             FROM users u JOIN email_auth e ON e.user_id = u.id
            WHERE u.status='provisional' AND e.status='verified' AND (u.grade=? OR u.grade=?)
            ORDER BY u.created_at DESC`,
        ).bind(myGrade, session.user.grade ?? myGrade).all<Record<string, unknown>>()
      : await env.DB.prepare(
          `SELECT u.id, u.grade, u.klass, u.name, e.email_enc
             FROM users u JOIN email_auth e ON e.user_id = u.id
            WHERE u.status='provisional' AND e.status='verified'
            ORDER BY u.created_at DESC`,
        ).all<Record<string, unknown>>();
    await env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)")
      .bind(uuid(), session.user.id, "claims_list", session.user.id, nowISO())
      .run();
    return json({
      claims: rows.results
        .filter((r) => canTouchClaim(me, { grade: (r.grade as string) ?? null, klass: (r.klass as string) ?? null, name: (r.name as string) ?? null }))
        .map((r) => ({
          id: r.id,
          grade: r.grade,
          klass: r.klass,
          name: r.name,
          emailMasked: String(r.email_enc ?? "").includes("***") ? String(r.email_enc) : maskEmail(String(r.email_enc ?? "")),
        })),
    });
  }

  // ── POST /api/auth/claims/:id/resolve （「自分です」=統合 / 「違います」=破棄）──
  if (path.startsWith("/api/auth/claims/") && path.endsWith("/resolve") && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!session) return fail("auth_required", "学校アカウントでログインしてください", 401);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    const id = decodeURIComponent(path.slice("/api/auth/claims/".length, -"/resolve".length));
    const body = (await req.json().catch(() => null)) as { merge?: boolean } | null;
    const claim = await env.DB.prepare("SELECT id, status, grade, klass, name FROM users WHERE id=?")
      .bind(id)
      .first<{ id: string; status: string; grade: string | null; klass: string | null; name: string | null }>();
    if (!claim || claim.status !== "provisional" || claim.id === session.user.id) {
      return fail("not_found", "仮アカウントが見つかりません", 404);
    }
    // 一覧に出る条件と同じ相手だけを統合・破棄できる（IDを当てられても他人の記録を触れない）
    if (!canTouchClaim(
      { grade: session.user.grade, klass: session.user.klass, name: session.user.name ?? null },
      { grade: claim.grade, klass: claim.klass, name: claim.name },
    )) return fail("not_found", "仮アカウントが見つかりません", 404);
    if (body?.merge) {
      const verifiedEmail = await env.DB.prepare(
        "SELECT id FROM email_auth WHERE user_id=? AND status='verified' LIMIT 1",
      )
        .bind(id)
        .first<{ id: string }>();
      if (!verifiedEmail) return fail("claim_unverified", "仮アカウントの個人メール確認が完了していません", 409);
      // 学習状態を本人へ合算（8.3 の規則: 回数は加算、状態は新しい側）
      const states = await env.DB.prepare("SELECT * FROM item_state WHERE user_id=?").bind(id).all<Record<string, unknown>>();
      for (const st of states.results) {
        await env.DB.prepare(
          `INSERT INTO item_state (user_id,item_id,dir,asked,correct,err,last_asked,last_wrong,last_ok_day,ok_days,ms_ema,streak,level,err_seed,client_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(user_id,item_id,dir) DO UPDATE SET
             asked=asked+excluded.asked, correct=correct+excluded.correct,
             err=MAX(err,excluded.err),
             last_wrong=CASE WHEN COALESCE(excluded.client_at,0) >= COALESCE(client_at,0) THEN excluded.last_wrong ELSE last_wrong END,
             last_asked=CASE WHEN COALESCE(excluded.client_at,0) >= COALESCE(client_at,0) THEN excluded.last_asked ELSE last_asked END,
             last_ok_day=CASE WHEN COALESCE(excluded.client_at,0) >= COALESCE(client_at,0) THEN excluded.last_ok_day ELSE last_ok_day END,
             ok_days=CASE WHEN COALESCE(excluded.client_at,0) >= COALESCE(client_at,0) THEN excluded.ok_days ELSE ok_days END,
             ms_ema=CASE WHEN COALESCE(excluded.client_at,0) >= COALESCE(client_at,0) THEN excluded.ms_ema ELSE ms_ema END,
             streak=CASE WHEN COALESCE(excluded.client_at,0) >= COALESCE(client_at,0) THEN excluded.streak ELSE streak END,
             level=CASE WHEN COALESCE(excluded.client_at,0) >= COALESCE(client_at,0) THEN excluded.level ELSE level END,
             err_seed=CASE WHEN COALESCE(excluded.client_at,0) >= COALESCE(client_at,0) THEN excluded.err_seed ELSE err_seed END,
             client_at=MAX(COALESCE(client_at,0),COALESCE(excluded.client_at,0))`,
        )
          .bind(
            session.user.id,
            st.item_id,
            st.dir,
            st.asked,
            st.correct,
            st.err,
            st.last_asked,
            st.last_wrong,
            st.last_ok_day,
            st.ok_days,
            st.ms_ema,
            st.streak,
            st.level,
            st.err_seed,
            st.client_at,
          )
          .run();
      }
      const days = await env.DB.prepare("SELECT * FROM daily_log WHERE user_id=?").bind(id).all<Record<string, unknown>>();
      for (const d of days.results) {
        await env.DB.prepare(
          `INSERT INTO daily_log (user_id,date,cnt_self,cnt_choice,cnt_typed,cnt_ranked,discarded,sum_ms,study_sec)
           VALUES (?,?,?,?,?,?,?,?,?)
           ON CONFLICT(user_id,date) DO UPDATE SET
             cnt_self=cnt_self+excluded.cnt_self, cnt_choice=cnt_choice+excluded.cnt_choice,
             cnt_typed=cnt_typed+excluded.cnt_typed, cnt_ranked=cnt_ranked+excluded.cnt_ranked,
             discarded=discarded+excluded.discarded, sum_ms=sum_ms+excluded.sum_ms, study_sec=study_sec+excluded.study_sec`,
        )
          .bind(session.user.id, d.date, d.cnt_self, d.cnt_choice, d.cnt_typed, d.cnt_ranked, d.discarded, d.sum_ms, d.study_sec)
          .run();
      }
      const bookDays = await env.DB.prepare("SELECT * FROM daily_book_log WHERE user_id=?").bind(id).all<Record<string, unknown>>();
      for (const d of bookDays.results) {
        await env.DB.prepare(
          `INSERT INTO daily_book_log (user_id,date,book_id,cnt_self,cnt_choice,cnt_typed,cnt_ranked,study_sec)
           VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT(user_id,date,book_id) DO UPDATE SET
             cnt_self=cnt_self+excluded.cnt_self, cnt_choice=cnt_choice+excluded.cnt_choice,
             cnt_typed=cnt_typed+excluded.cnt_typed, cnt_ranked=cnt_ranked+excluded.cnt_ranked,
             study_sec=study_sec+excluded.study_sec`,
        )
          .bind(session.user.id, d.date, d.book_id, d.cnt_self, d.cnt_choice, d.cnt_typed, d.cnt_ranked, d.study_sec)
          .run();
      }
      // 仮アカウントが持つ自作テストは本人の所有へ移す
      await env.DB.prepare("UPDATE books SET owner_id=? WHERE owner_id=? AND kind='my'").bind(session.user.id, id).run();
      // 個人試験日程と既読も本人へ引き継ぐ
      await env.DB.prepare("UPDATE exam_events SET owner_id=? WHERE owner_id=?").bind(session.user.id, id).run();
      await env.DB.prepare("INSERT OR IGNORE INTO notice_reads (user_id, notice_id, read_at) SELECT ?, notice_id, read_at FROM notice_reads WHERE user_id=?").bind(session.user.id, id).run();
      // 研究データ: 同意状態と仮名IDの記録を本人へ付け替える（孤児を残さない）
      const claimUser = await env.DB.prepare("SELECT research_consent, consent_at FROM users WHERE id=?").bind(id).first<{ research_consent: number; consent_at: string | null }>();
      if (Number(claimUser?.research_consent) === 1) {
        await env.DB.prepare("UPDATE users SET research_consent=1, consent_at=COALESCE(consent_at, ?) WHERE id=?").bind(claimUser?.consent_at ?? nowISO(), session.user.id).run();
      }
      if (env.RESEARCH_PID_KEY) {
        const oldPid = await pseudonymId(env.RESEARCH_PID_KEY, id);
        const newPid = await pseudonymId(env.RESEARCH_PID_KEY, session.user.id);
        const rd = await env.DB.prepare("SELECT set_id, phase, score, consent_at FROM research_data WHERE pid=?").bind(oldPid).all<{ set_id: string; phase: string; score: number; consent_at: string }>();
        for (const row of rd.results) {
          await env.DB.prepare(
            `INSERT INTO research_data (pid,set_id,phase,score,consent_at) VALUES (?,?,?,?,?)
             ON CONFLICT(pid,set_id,phase) DO UPDATE SET score=research_data.score+excluded.score`,
          ).bind(newPid, row.set_id, row.phase, row.score, row.consent_at).run();
        }
        await env.DB.prepare("DELETE FROM research_data WHERE pid=?").bind(oldPid).run();
      }
      // Chromebookで設定した未確認メールより、本人確認済みの仮アカウントのメールを引き継ぐ。
      await env.DB.prepare("DELETE FROM email_auth WHERE user_id=?").bind(session.user.id).run();
      await env.DB.prepare("UPDATE email_auth SET user_id=? WHERE id=?").bind(session.user.id, verifiedEmail.id).run();
      // 仮アカウント側の記録を消す
      await env.DB.prepare("DELETE FROM item_state WHERE user_id=?").bind(id).run();
      await env.DB.prepare("DELETE FROM daily_log WHERE user_id=?").bind(id).run();
      await env.DB.prepare("DELETE FROM daily_book_log WHERE user_id=?").bind(id).run();
      await env.DB.prepare("DELETE FROM users WHERE id=?").bind(id).run();
      await env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)")
        .bind(uuid(), session.user.id, "claim_merge", id, nowISO())
        .run();
      return json({ merged: true });
    }
    // 「違います」= 破棄。仮アカウントではログインできなくする
    // 仮アカウントの自作テスト（と問題）を先に消す（users の外部キーで止まらないように）
    await env.DB.prepare("DELETE FROM books WHERE owner_id=? AND kind='my'").bind(id).run();
    if (env.RESEARCH_PID_KEY) {
      await env.DB.prepare("DELETE FROM research_data WHERE pid=?").bind(await pseudonymId(env.RESEARCH_PID_KEY, id)).run();
    }
    await env.DB.prepare("DELETE FROM email_auth WHERE user_id=?").bind(id).run();
    await env.DB.prepare("DELETE FROM item_state WHERE user_id=?").bind(id).run();
    await env.DB.prepare("DELETE FROM daily_log WHERE user_id=?").bind(id).run();
    await env.DB.prepare("DELETE FROM daily_book_log WHERE user_id=?").bind(id).run();
    await env.DB.prepare("DELETE FROM users WHERE id=?").bind(id).run();
    await env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)")
      .bind(uuid(), session.user.id, "claim_discard", id, nowISO())
      .run();
    return json({ discarded: true });
  }

  // ── POST /api/auth/logout ──
  if (path === "/api/auth/logout" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (session) {
      await env.DB.prepare("UPDATE sessions SET revoked_at=? WHERE id=?").bind(nowISO(), session.sessionId).run();
    }
    return json({ loggedOut: true }, 200, {
      "set-cookie": [clearCookie(req, sessionCookieName(req)), clearCookie(req, csrfCookieName(req))],
    });
  }

  // ── GET /api/notices ──
  if (path === "/api/notices" && method === "GET") {
    if (!(await rateLimit(env, `notices:${bucketOf(req, session)}`, 10, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    // 教員・管理者は管理画面のために全件（50件まで）、それ以外は直近10件。重要なものを先に出す。
    const isStaff = session?.user.role === "teacher" || session?.user.role === "admin";
    const rows = await env.DB.prepare(
      `SELECT n.id, n.body, n.title, n.importance, n.author, n.created_at,
              CASE WHEN ? IS NOT NULL AND EXISTS (SELECT 1 FROM notice_reads r WHERE r.user_id = ? AND r.notice_id = n.id) THEN 1 ELSE 0 END AS is_read
         FROM notices n ORDER BY (n.importance = 'important') DESC, n.created_at DESC LIMIT ?`,
    )
      .bind(session?.user.id ?? null, session?.user.id ?? null, isStaff ? 50 : 10)
      .all();
    return json({ notices: rows.results.map(noticeOut) });
  }

  // ── POST /api/notices/read （既読にする。自分の既読だけ）──
  if (path === "/api/notices/read" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (!(await rateLimit(env, `notices-read:${session.user.id}`, 30, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
    const ids = Array.isArray(body?.ids) ? body!.ids.filter((x): x is string => typeof x === "string" && x.length <= 64).slice(0, 20) : [];
    if (ids.length === 0) return json({ marked: 0 });
    await env.DB.batch(
      ids.map((id) =>
        env.DB.prepare("INSERT OR IGNORE INTO notice_reads (user_id, notice_id, read_at) SELECT ?, id, ? FROM notices WHERE id = ?").bind(session.user.id, nowISO(), id),
      ),
    );
    return json({ marked: ids.length });
  }

  // ── GET/POST /api/exams ・ PUT/DELETE /api/exams/:id ──
  if (path === "/api/exams" || path.startsWith("/api/exams/")) {
    const isStaff = session?.user.role === "teacher" || session?.user.role === "admin";
    if (path === "/api/exams" && method === "GET") {
      if (!session) return fail("auth_required", "ログインが必要です", 401);
      if (session.user.role === "guest") return fail("forbidden", "ログインした生徒だけが日程を利用できます", 403);
      if (await foreignUser(req, session)) return fail("forbidden", "他の利用者の日程は見られません", 403);
      if (!(await rateLimit(env, `exams:${bucketOf(req, session)}`, 30, 60))) return fail("rate_limited", "回数が多すぎます", 429);
      const rows = await env.DB.prepare(
        "SELECT id, date, title, details, owner_id FROM exam_events WHERE owner_id IS NULL OR owner_id=? ORDER BY date, id",
      )
        .bind(session.user.id)
        .all<Record<string, unknown>>();
      return json({ exams: rows.results.map(examOut) });
    }

    if (method !== "POST" && method !== "PUT" && method !== "DELETE") return fail("not_found", "エンドポイントがありません", 404);
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (session.user.role === "guest") return fail("forbidden", "ログインした生徒だけが日程を利用できます", 403);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    if (await foreignUser(req, session)) return fail("forbidden", "他の利用者の日程は変更できません", 403);
    if (!(await rateLimit(env, `exams:${bucketOf(req, session)}`, 30, 60))) return fail("rate_limited", "回数が多すぎます", 429);

    if (path === "/api/exams") {
      if (method !== "POST") return fail("not_found", "エンドポイントがありません", 404);
      const body = (await req.json().catch(() => null)) as { visibility?: unknown } | null;
      if (body?.visibility !== "shared" && body?.visibility !== "private") {
        return fail("invalid", "公開範囲を正しく指定してください", 400);
      }
      if (body.visibility === "shared" && !isStaff) return fail("forbidden", "共有日程の登録は教員・管理者だけができます", 403);
      const fields = checkExamFields(body);
      if (!fields.ok) return fail("invalid", fields.message, 400);
      const id = uuid();
      const timestamp = nowISO();
      const ownerId = body.visibility === "private" ? session.user.id : null;
      await env.DB.prepare(
        "INSERT INTO exam_events (id, date, title, details, owner_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      )
        .bind(id, fields.date, fields.title, fields.details, ownerId, session.user.id, timestamp, timestamp)
        .run();
      if (body.visibility === "shared") {
        await env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)")
          .bind(uuid(), session.user.id, "exam_create", id, timestamp)
          .run();
      }
      return json({
        exam: examOut({ id, date: fields.date, title: fields.title, details: fields.details, owner_id: ownerId }),
      });
    }

    const id = decodeURIComponent(path.slice("/api/exams/".length));
    const existing = await env.DB.prepare("SELECT id, owner_id FROM exam_events WHERE id=?")
      .bind(id)
      .first<{ id: string; owner_id: string | null }>();
    if (!existing) return fail("not_found", "日程が見つかりません", 404);
    if (existing.owner_id === null ? !isStaff : existing.owner_id !== session.user.id) {
      return fail("forbidden", "この日程を変更する権限がありません", 403);
    }

    if (method === "PUT") {
      const fields = checkExamFields(await req.json().catch(() => null));
      if (!fields.ok) return fail("invalid", fields.message, 400);
      const timestamp = nowISO();
      await env.DB.prepare("UPDATE exam_events SET date=?, title=?, details=?, updated_at=? WHERE id=?")
        .bind(fields.date, fields.title, fields.details, timestamp, id)
        .run();
      if (existing.owner_id === null) {
        await env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)")
          .bind(uuid(), session.user.id, "exam_update", id, timestamp)
          .run();
      }
      return json({ updated: true });
    }

    await env.DB.prepare("DELETE FROM exam_events WHERE id=?").bind(id).run();
    if (existing.owner_id === null) {
      await env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)")
        .bind(uuid(), session.user.id, "exam_delete", id, nowISO())
        .run();
    }
    return json({ deleted: true });
  }

  // ── POST /api/teacher/notices ・ PUT/DELETE /api/teacher/notices/:id （お知らせの配信管理。教員・管理者）──
  if (path === "/api/teacher/notices" || path.startsWith("/api/teacher/notices/")) {
    if (method !== "POST" && method !== "PUT" && method !== "DELETE") return fail("not_found", "エンドポイントがありません", 404);
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (session.user.role !== "teacher" && session.user.role !== "admin") return fail("forbidden", "教員権限が必要です", 403);
    if (!(await rateLimit(env, `notices-admin:${session.user.id}`, 10, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    const author = session.user.nickname ?? session.user.name ?? "教員";
    const audit = (action: string, target: string | null) =>
      env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)").bind(uuid(), session.user.id, action, target, nowISO()).run();
    if (path === "/api/teacher/notices") {
      if (method !== "POST") return fail("not_found", "エンドポイントがありません", 404);
      const v = checkNotice(await req.json().catch(() => null));
      if (!v.ok) return fail("invalid", v.message, 400);
      const id = uuid();
      await env.DB.prepare("INSERT INTO notices (id, body, title, importance, audience, created_by, author, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(id, v.body, v.title, v.importance, "all", session.user.id, author, nowISO())
        .run();
      await audit("notice_create", id);
      return json({ id });
    }
    const id = decodeURIComponent(path.slice("/api/teacher/notices/".length));
    const found = await env.DB.prepare("SELECT id, created_by FROM notices WHERE id = ?").bind(id).first<{ id: string; created_by: string | null }>();
    if (!found) return fail("not_found", "お知らせが見つかりません", 404);
    // 他の教員が書いたものは管理者だけが直せる（自分の分だけ編集・削除）
    if (session.user.role !== "admin" && found.created_by !== session.user.id) return fail("forbidden", "自分が作成したお知らせだけ変更できます", 403);
    if (method === "PUT") {
      const v = checkNotice(await req.json().catch(() => null));
      if (!v.ok) return fail("invalid", v.message, 400);
      await env.DB.prepare("UPDATE notices SET body=?, title=?, importance=?, updated_at=? WHERE id=?").bind(v.body, v.title, v.importance, nowISO(), id).run();
      await audit("notice_update", id);
      return json({ updated: true });
    }
    await env.DB.prepare("DELETE FROM notices WHERE id = ?").bind(id).run();
    await audit("notice_delete", id);
    return json({ deleted: true });
  }

  // ── POST /api/me （ニックネーム・ランキング参加・同意）／ DELETE /api/me （アカウントの即時削除）──
  if (path === "/api/me" && (method === "POST" || method === "DELETE")) {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (!(await rateLimit(env, `me:${session.user.id}`, 20, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    const me = await env.DB.prepare("SELECT id, name, school_no, status, role, nickname, rank_opt_in FROM users WHERE id = ?")
      .bind(session.user.id)
      .first<Record<string, unknown>>();
    if (!me) return fail("not_found", "利用者が見つかりません", 404);
    const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

    if (method === "DELETE") {
      // 11.7: 利用者単位で一括削除。取り消せないので、画面と同じ「削除」の入力を必須にする。
      if (body.confirm !== "削除") return fail("invalid", "確認のため「削除」と入力してください", 400);
      if (me.role !== "student") return fail("forbidden", "教員・管理者のアカウントはここから削除できません", 403);
      const id = session.user.id;
      const researchStatements = [];
      if (env.RESEARCH_PID_KEY) {
        const pid = await pseudonymId(env.RESEARCH_PID_KEY, id);
        researchStatements.push(env.DB.prepare("DELETE FROM research_data WHERE pid=?").bind(pid));
      }
      await env.DB.batch([
        env.DB.prepare("DELETE FROM notice_reads WHERE user_id=?").bind(id),
        env.DB.prepare("DELETE FROM sync_events WHERE user_id=?").bind(id),
        env.DB.prepare("DELETE FROM item_state WHERE user_id=?").bind(id),
        env.DB.prepare("DELETE FROM daily_log WHERE user_id=?").bind(id),
        env.DB.prepare("DELETE FROM daily_book_log WHERE user_id=?").bind(id),
        env.DB.prepare("DELETE FROM email_auth WHERE user_id=?").bind(id),
        env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(id),
        // 自作テストは items → books → users の順で消す（外部キーで失敗しないように）
        env.DB.prepare("DELETE FROM items WHERE book_id IN (SELECT id FROM books WHERE owner_id=? AND kind='my')").bind(id),
        env.DB.prepare("DELETE FROM books WHERE owner_id=? AND kind='my'").bind(id),
        env.DB.prepare("DELETE FROM users WHERE id=?").bind(id),
        // 削除した事実だけを残す（誰かは残さない）
        env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)").bind(uuid(), null, "account_delete", null, nowISO()),
        ...researchStatements,
      ]);
      return json({ deleted: true }, 200, { "set-cookie": [clearCookie(req, sessionCookieName(req)), clearCookie(req, csrfCookieName(req))] });
    }

    const sets: string[] = [];
    const vals: unknown[] = [];
    let nickname = (me.nickname as string | null) ?? null;
    if (body.nickname !== undefined) {
      if (body.nickname === null || body.nickname === "") {
        nickname = null;
      } else {
        const c = checkNickname(body.nickname, { name: me.name as string | null, schoolNo: me.school_no as string | null });
        if (!c.ok) return fail("invalid_nickname", c.message, 400);
        nickname = c.value;
      }
      sets.push("nickname=?");
      vals.push(nickname);
    }
    if (body.rankOptIn !== undefined) {
      if (typeof body.rankOptIn !== "boolean") return fail("invalid", "rankOptIn が不正です", 400);
      // 4.5 / 10.3: 仮アカウントはランキングの対象外。参加にはニックネームが要る。
      if (body.rankOptIn && me.status !== "active") return fail("provisional", "仮アカウントはランキングに参加できません。学校のChromebookで「自分です」を選んでください", 403);
      if (body.rankOptIn && !nickname) return fail("nickname_required", "先にニックネームを決めてください", 400);
      sets.push("rank_opt_in=?");
      vals.push(body.rankOptIn ? 1 : 0);
    } else if (body.nickname !== undefined && nickname === null && Number(me.rank_opt_in) === 1) {
      // ニックネームを消したら参加も外す（名前なしで載せない）
      sets.push("rank_opt_in=0");
    }
    if (body.researchConsent !== undefined) {
      if (typeof body.researchConsent !== "boolean") return fail("invalid", "researchConsent が不正です", 400);
      sets.push("research_consent=?", "consent_at=?");
      vals.push(body.researchConsent ? 1 : 0, nowISO());
      if (!body.researchConsent && env.RESEARCH_PID_KEY) {
        const pid = await pseudonymId(env.RESEARCH_PID_KEY, session.user.id);
        await env.DB.prepare("DELETE FROM research_data WHERE pid=?").bind(pid).run();
      }
    }
    if (body.termsVersion !== undefined) {
      if (body.termsVersion !== TERMS_VERSION) return fail("invalid", "利用規約の版が古いか不正です。画面を読み込み直してください", 400);
      sets.push("terms_version=?", "terms_at=?");
      vals.push(TERMS_VERSION, nowISO());
    }
    if (sets.length === 0) return fail("invalid", "変更する項目がありません", 400);
    await env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id=?`).bind(...vals, session.user.id).run();
    const after = await env.DB.prepare("SELECT nickname, rank_opt_in, research_consent, consent_at, terms_version, terms_at FROM users WHERE id=?")
      .bind(session.user.id)
      .first<Record<string, unknown>>();
    return json({
      nickname: after?.nickname ?? null,
      rankOptIn: Number(after?.rank_opt_in) === 1,
      account: {
        termsVersion: after?.terms_version ?? null,
        termsAt: after?.terms_at ?? null,
        researchConsent: Number(after?.research_consent) === 1,
        consentAt: after?.consent_at ?? null,
        termsCurrent: TERMS_VERSION,
      },
    });
  }

  // ── POST /api/export/research （研究用データの書き出し。管理者のみ。11.5）──
  // 研究に同意した利用者だけを、仮名ID（pid）に置き換えて出す。クラス・番号・氏名・メールは含めない。
  if (path === "/api/export/research" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (session.user.role !== "admin") return fail("forbidden", "管理者権限が必要です", 403);
    if (!(await rateLimit(env, `export:${session.user.id}`, 5, 86400))) return fail("rate_limited", "書き出しは1日5回までです", 429);
    if (!env.RESEARCH_PID_KEY) return fail("not_configured", "RESEARCH_PID_KEY が未設定のため書き出せません（11.5：仮名化の鍵は別管理）", 503);
    const fmt = ((await req.json().catch(() => ({}))) as { format?: string }).format === "csv" ? "csv" : "json";
    const users = await env.DB.prepare("SELECT id FROM users WHERE research_consent = 1 AND status = 'active' AND role = 'student'").all<{ id: string }>();
    const pid = new Map<string, string>();
    for (const u of users.results) pid.set(u.id, await pseudonymId(env.RESEARCH_PID_KEY, u.id));
    const ids = [...pid.keys()];
    const daily: Array<Array<unknown>> = [];
    const items: Array<Array<unknown>> = [];
    const research: Array<Array<unknown>> = [];
    for (const part of chunk(ids, 40)) {
      const ph = part.map(() => "?").join(",");
      const pids = part.map((id) => pid.get(id)!);
      const researchPh = pids.map(() => "?").join(",");
      const d = await env.DB.prepare(
        `SELECT user_id, date, cnt_self, cnt_choice, cnt_typed, cnt_ranked, discarded, sum_ms, study_sec FROM daily_log WHERE user_id IN (${ph}) ORDER BY date`,
      )
        .bind(...part)
        .all<Record<string, unknown>>();
      for (const r of d.results) daily.push([pid.get(String(r.user_id)), r.date, r.cnt_self, r.cnt_choice, r.cnt_typed, r.cnt_ranked, r.discarded, r.sum_ms, r.study_sec]);
      const st = await env.DB.prepare(
        `SELECT user_id, item_id, dir, asked, correct, err, level, ms_ema, streak, ok_days FROM item_state WHERE user_id IN (${ph}) AND asked > 0`,
      )
        .bind(...part)
        .all<Record<string, unknown>>();
      for (const r of st.results) items.push([pid.get(String(r.user_id)), r.item_id, r.dir, r.asked, r.correct, r.err, r.level, r.ms_ema, r.streak, r.ok_days]);
      if (pids.length > 0) {
        const rd = await env.DB.prepare(
          `SELECT pid,set_id,phase,score,consent_at FROM research_data WHERE pid IN (${researchPh}) ORDER BY consent_at,set_id`,
        )
          .bind(...pids)
          .all<Record<string, unknown>>();
        for (const r of rd.results) research.push([r.pid, r.set_id, r.phase, r.score, r.consent_at]);
      }
    }
    await env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)")
      .bind(uuid(), session.user.id, "export_research", String(ids.length), nowISO())
      .run();
    const dailyHead = ["pid", "date", "cnt_self", "cnt_choice", "cnt_typed", "cnt_ranked", "discarded", "sum_ms", "study_sec"];
    const itemsHead = ["pid", "item_id", "dir", "asked", "correct", "err", "level", "ms_ema", "streak", "ok_days"];
    const researchHead = ["pid", "set_id", "phase", "score", "consent_at"];
    if (fmt === "csv") {
      return json({ format: "csv", participants: ids.length, dailyCsv: toCsv(dailyHead, daily), itemsCsv: toCsv(itemsHead, items), researchCsv: toCsv(researchHead, research) });
    }
    const obj = (head: string[], rows: Array<Array<unknown>>) => rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
    return json({ format: "json", participants: ids.length, daily: obj(dailyHead, daily), items: obj(itemsHead, items), research: obj(researchHead, research) });
  }

  // ── GET /api/analytics/class はこの下 ──

  // ── GET/DELETE /api/devices ──
  if (path === "/api/devices" && method === "GET") {
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (!(await rateLimit(env, `devices:${bucketOf(req, session)}`, 10, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    const rows = await env.DB.prepare("SELECT id, device_name, created_at, last_seen_at FROM sessions WHERE user_id=? AND revoked_at IS NULL ORDER BY last_seen_at DESC")
      .bind(session.user.id)
      .all<Record<string, unknown>>();
    return json({
      devices: rows.results.map((d) => ({
        id: d.id,
        deviceName: d.device_name ?? "端末",
        createdAt: d.created_at,
        lastSeenAt: d.last_seen_at,
        current: d.id === session.sessionId,
      })),
    });
  }
  if (path.startsWith("/api/devices/") && method === "DELETE") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    const id = decodeURIComponent(path.slice("/api/devices/".length));
    await env.DB.prepare("UPDATE sessions SET revoked_at=? WHERE id=? AND user_id=?").bind(nowISO(), id, session.user.id).run();
    return json({ revoked: true });
  }

  // ── PUT /api/teacher/books/:id/settings （教材の設定: 選択肢の数。教員・管理者）──
  if (path.startsWith("/api/teacher/books/") && path.endsWith("/settings") && method === "PUT") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (session.user.role !== "teacher" && session.user.role !== "admin") return fail("forbidden", "教員権限が必要です", 403);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    if (!(await rateLimit(env, `book-settings:${session.user.id}`, 30, 60))) return fail("rate_limited", "保存の回数が多すぎます", 429);
    const id = decodeURIComponent(path.slice("/api/teacher/books/".length, -"/settings".length));
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || !("choiceCount" in body)) {
      return fail("invalid", "choiceCount を指定してください", 400);
    }
    const raw = (body as { choiceCount?: unknown }).choiceCount;
    const choiceCount = raw === null ? null : parseChoiceCount(raw);
    if (raw !== null && choiceCount === undefined) return fail("invalid", "選択肢の数は2〜16にしてください", 400);
    const existing = await env.DB.prepare("SELECT id FROM books WHERE id = ? AND kind <> 'my'").bind(id).first();
    if (!existing) return fail("not_found", "教材が見つかりません", 404);
    await env.DB.prepare("UPDATE books SET choice_count = ? WHERE id = ?").bind(choiceCount, id).run();
    return json({ choiceCount: choiceCount ?? undefined });
  }

  // ── POST /api/teacher/books/import （教材の取込: preview / commit。M1/M2/M4）──
  if (path === "/api/teacher/books/import" && method === "POST") {
    if (!originOk(req)) return fail("bad_origin", "許可されていないオリジンです", 403);
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (session.user.role !== "teacher" && session.user.role !== "admin") return fail("forbidden", "教員権限が必要です", 403);
    if (!csrfOk(req, session)) return fail("csrf", "CSRFトークンが一致しません", 403);
    if (!(await rateLimit(env, `import:${session.user.id}`, 10, 60))) return fail("rate_limited", "取込の回数が多すぎます", 429);
    const body = await req.json().catch(() => null);
    const mode = (body as { mode?: string } | null)?.mode === "commit" ? "commit" : "preview";
    const v = validateImportBook(body);
    if (!v.ok) return fail("invalid", v.message, 400);
    const book = v.book;
    // 自作テストは教材ではない。IDを指定して上書き・公開することはできない
    const existingBook = await env.DB.prepare("SELECT version, kind FROM books WHERE id=?").bind(book.id).first<{ version: number; kind: string }>();
    if (existingBook?.kind === "my") return fail("reserved", "自作テストは教材として取り込めません", 400);

    const existingRows = await env.DB.prepare(
      "SELECT id, no, prompt, answer, group_no, pos, example, gen, distractors, reading, sentence, choices, explanation FROM items WHERE book_id = ?",
    ).bind(book.id).all<Record<string, unknown>>();
    const existing: ExistingItem[] = existingRows.results.map((r) => ({
      id: String(r.id),
      no: r.no === null ? null : Number(r.no),
      uid: r.no === null ? String(r.id).slice(book.id.length + 1) : undefined,
      prompt: String(r.prompt),
      answer: String(r.answer),
      group_no: r.group_no === null ? null : Number(r.group_no),
      pos: r.pos === null ? null : String(r.pos),
      example: r.example === null ? null : String(r.example),
      gen: r.gen === null ? null : String(r.gen),
      distractors: r.distractors ? JSON.parse(String(r.distractors)) as string[] : null,
      reading: r.reading === null ? null : String(r.reading),
      sentence: r.sentence === null ? null : String(r.sentence),
      choices: r.choices ? JSON.parse(String(r.choices)) as string[] : null,
      explanation: r.explanation === null ? null : String(r.explanation),
    }));
    const diff = diffBook(existing, book.items, book.subject);
    const summary = summarizeDiff(diff);

    if (mode === "preview") {
      return json({ preview: true, summary });
    }

    // commit: 明示的な選択肢が無い英単語は、選択肢候補を先に作る（M1: 出題時に計算しない）
    const prepared = book.items.map((it, i) => ({
      ...it,
      distractors: it.choices && it.choices.length > 0
        ? it.distractors
        : it.distractors && it.distractors.length > 0
          ? it.distractors
          : book.subject === "english"
            ? makeDistractors(book.items, i)
            : undefined,
    }));

    // 教材の版を上げる（8.4）
    const exists = existingBook;
    if (exists) {
      await env.DB.prepare("UPDATE books SET title=?, version=?, item_count=?, subject=?, kind=? WHERE id=?")
        .bind(book.title, Number(exists.version) + 1, prepared.length, book.subject, book.kind, book.id)
        .run();
    } else {
      await env.DB.prepare("INSERT INTO books (id, subject, kind, title, version, scope, item_count) VALUES (?,?,?,?,1,'school',?)")
        .bind(book.id, book.subject, book.kind, book.title, prepared.length)
        .run();
    }

    // 追加・変更は upsert。学習状態は item_id が変わらないので引き継がれる（8.4）
    const statements = prepared.map((it) => {
      const id = it.no !== undefined ? `${book.id}:${it.no}` : `${book.id}:${it.uid ?? it.prompt}`;
      return env.DB.prepare(
        `INSERT INTO items (id, book_id, no, prompt, answer, group_no, pos, example, gen, distractors, reading, sentence, choices, explanation)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET
           prompt=excluded.prompt, answer=excluded.answer, group_no=excluded.group_no, pos=excluded.pos, example=excluded.example,
           gen=excluded.gen, distractors=excluded.distractors, reading=excluded.reading, sentence=excluded.sentence,
           choices=excluded.choices, explanation=excluded.explanation`,
      ).bind(
        id,
        book.id,
        it.no ?? null,
        it.prompt,
        it.answer,
        it.group_no ?? null,
        it.pos ?? null,
        it.example ?? null,
        it.gen ?? null,
        it.distractors ? JSON.stringify(it.distractors) : null,
        it.reading ?? null,
        it.sentence ?? null,
        it.choices ? JSON.stringify(it.choices) : null,
        it.explanation ?? null,
      );
    });
    for (const part of chunk(statements, 40)) await env.DB.batch(part);

    // 削除された項目の記録は90日残す（8.4）。項目自体は消すが、item_state は残す。
    for (const r of diff.removed) {
      await env.DB.prepare("DELETE FROM items WHERE id=?").bind(r.id).run();
    }
    await env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)")
      .bind(uuid(), session.user.id, "book_import", book.id, nowISO())
      .run();

    // 変更を利用者へ知らせる（8.4）。同じ本文が直近に並ぶと重複して見えるので、
    // 同一文が既にあれば新しいもので置き換える（デザイン監査の合格ライン4）。
    if (summary.added + summary.changed + summary.removed > 0) {
      const noticeBody = `教材「${book.title}」を更新しました（追加${summary.added}件・変更${summary.changed}件・削除${summary.removed}件）。`;
      const dup = await env.DB.prepare("SELECT id FROM notices WHERE body = ? AND created_by = ? LIMIT 1")
        .bind(noticeBody, session.user.id)
        .first<{ id: string }>();
      if (dup) {
        await env.DB.prepare("UPDATE notices SET created_at = ? WHERE id = ?").bind(nowISO(), dup.id).run();
      } else {
        await env.DB.prepare("INSERT INTO notices (id, body, audience, created_by, author, created_at) VALUES (?,?,?,?,?,?)")
          .bind(uuid(), noticeBody, "all", session.user.id, session.user.nickname ?? session.user.name ?? "教員", nowISO())
          .run();
      }
    }
    return json({ preview: false, summary, version: exists ? Number(exists.version) + 1 : 1 });
  }

  // ── GET /api/ranking ──
  if (path === "/api/ranking" && method === "GET") {
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (!(await rateLimit(env, `ranking:${bucketOf(req, session)}`, 10, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    // 4.5: 週間・月間。1問以上解いた人の1人あたり平均で比べる（人数差の影響を除く）
    const days = new URL(req.url).searchParams.get("period") === "month" ? 30 : 7;
    const since = `date('now','-${days} day')`;
    // 学年と組を正規化してから集計する（"3-1" と "1" の表記ゆれ、別学年の同じ組番号を混ぜない）
    const classRows = await env.DB.prepare(
      `SELECT u.grade AS grade, u.klass AS klass, p.total AS total
         FROM (
           SELECT user_id, SUM(cnt_ranked) AS total,
                  SUM(cnt_self + cnt_choice + cnt_typed) AS answered
             FROM daily_log WHERE date >= ${since} GROUP BY user_id
         ) p
         JOIN users u ON u.id = p.user_id
        WHERE u.status='active' AND u.role='student' AND u.klass IS NOT NULL
          AND p.answered > 0`,
    ).all<{ grade: string | null; klass: string; total: number }>();
    const classAgg = new Map<string, { grade: string | null; cls: string; people: number; total: number }>();
    for (const r of classRows.results) {
      const grade = normalizeGrade(r.grade);
      const cls = classNumber(r.klass, grade) ?? String(r.klass);
      const key = `${grade}|${cls}`;
      const cur = classAgg.get(key) ?? { grade: grade || null, cls, people: 0, total: 0 };
      cur.people += 1;
      cur.total += Number(r.total ?? 0);
      classAgg.set(key, cur);
    }
    const classes = { results: [...classAgg.values()] };
    const personal = await env.DB.prepare(
      `SELECT COALESCE(u.nickname, '参加者') AS nickname, SUM(d.cnt_ranked) AS total, u.id AS uid
         FROM daily_log d JOIN users u ON u.id = d.user_id
        WHERE u.rank_opt_in=1 AND u.status='active' AND u.role='student' AND d.date >= ${since}
        GROUP BY u.id ORDER BY total DESC LIMIT 10`,
    ).all<{ nickname: string; total: number; uid: string }>();
    const all = await env.DB.prepare(
      `SELECT u.id AS uid, SUM(d.cnt_ranked) AS total
         FROM daily_log d JOIN users u ON u.id = d.user_id
        WHERE u.rank_opt_in=1 AND u.status='active' AND u.role='student' AND d.date >= ${since}
        GROUP BY u.id ORDER BY total DESC`,
    ).all<{ uid: string; total: number }>();
    const mine = session.user.role === "student"
      ? await env.DB.prepare(
          `SELECT COALESCE(SUM(cnt_ranked),0) AS total FROM daily_log WHERE user_id=? AND date >= ${since}`,
        )
          .bind(session.user.id)
          .first<{ total: number }>()
      : { total: 0 };
    const myIdx = all.results.findIndex((r) => r.uid === session.user.id);
    return json({
      period: days === 30 ? "month" : "week",
      classRanking: classes.results
        .filter((c) => c.people > 0)
        .map((c) => {
          const label = c.grade ? `${c.grade}-${c.cls}` : c.cls;
          return { klass: label, avg: c.total / c.people, people: c.people };
        })
        .sort((a, b) => b.avg - a.avg),
      personal: personal.results.map((p) => ({ nickname: p.nickname, count: Number(p.total) })),
      me: { rank: myIdx >= 0 ? myIdx + 1 : null, count: Number(mine?.total ?? 0) },
    });
  }

  // ── GET /api/audit ──
  // T1 / 11.2 S12: 教員・管理者が「誰が・いつ・何を見たか」を確認する。
  // 個人の学習記録そのものは返さず、操作の記録だけを返す。
  if (path === "/api/audit" && method === "GET") {
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (session.user.role !== "teacher" && session.user.role !== "admin") return fail("forbidden", "教員権限が必要です", 403);
    if (!(await rateLimit(env, `audit:${bucketOf(req, session)}`, 10, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    const limit = Math.min(200, Math.max(1, Number(new URL(req.url).searchParams.get("limit") ?? 100) || 100));
    // 「起動（自分の記録の読み出し）」は監査の対象外（9.2 の「個人の閲覧」ではない）。
    // 既定ではノイズになるので除く。?all=1 で全件。
    const all = new URL(req.url).searchParams.get("all") === "1";
    const rows = await env.DB.prepare(
      `SELECT a.id, a.action, a.target_id, a.created_at, u.name AS actor_name, u.nickname AS actor_nickname
         FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
        ${all ? "" : "WHERE a.action <> 'bootstrap'"}
        ORDER BY a.created_at DESC LIMIT ?`,
    )
      .bind(limit)
      .all<Record<string, unknown>>();
    return json({
      entries: rows.results.map((r) => ({
        id: r.id,
        action: r.action,
        targetId: r.target_id,
        actor: r.actor_nickname ?? r.actor_name ?? "不明",
        createdAt: r.created_at,
      })),
    });
  }

  // ── GET /api/analytics/class ──
  if (path === "/api/analytics/class" && method === "GET") {
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (session.user.role !== "teacher" && session.user.role !== "admin") return fail("forbidden", "教員権限が必要です", 403);
    if (!(await rateLimit(env, `class:${bucketOf(req, session)}`, 10, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    await env.DB.prepare("INSERT INTO audit_log (id, actor_id, action, target_id, created_at) VALUES (?,?,?,?,?)")
      .bind(uuid(), session.user.id, "class_analytics", null, nowISO())
      .run();
    // 個人は含めない集計だけを返す（9.1）。仮アカウントは数えない（10.3）。
    const rows = await env.DB.prepare(
      `SELECT u.grade AS grade, u.klass AS klass, COUNT(DISTINCT u.id) AS students,
              COUNT(DISTINCT CASE WHEN d.date >= date('now','-7 day') THEN u.id END) AS activeWeek,
              COALESCE(SUM(CASE WHEN d.date >= date('now','-7 day') THEN d.cnt_self + d.cnt_choice + d.cnt_typed END), 0) AS answersWeek
         FROM users u LEFT JOIN daily_log d ON d.user_id = u.id
        WHERE u.role='student' AND u.status='active' AND u.klass IS NOT NULL
        GROUP BY u.grade, u.klass ORDER BY u.grade, u.klass`,
    ).all<{ grade: string | null; klass: string; students: number; activeWeek: number; answersWeek: number }>();
    // よく間違える項目（クラス内で合算した初回の正答率の低い順。5回以上出題されたものだけ）
    const weak = await env.DB.prepare(
      `SELECT u.grade AS grade, u.klass AS klass, s.item_id AS item_id, SUM(s.asked) AS asked, SUM(s.correct) AS correct
         FROM item_state s JOIN users u ON u.id = s.user_id
        WHERE u.role='student' AND u.status='active' AND u.klass IS NOT NULL AND s.asked > 0
        GROUP BY u.grade, u.klass, s.item_id
       HAVING SUM(s.asked) >= 5`,
    ).all<{ grade: string | null; klass: string; item_id: string; asked: number; correct: number }>();
    const need = [...new Set(weak.results.map((w) => String(w.item_id)))];
    const label = new Map<string, { prompt: string; subject: string; title: string }>();
    for (const part of chunk(need, 40)) {
      const pairs = part.map((x) => x.split(":"));
      const found = await env.DB.prepare(
        `SELECT i.book_id AS book_id, i.no AS no, i.prompt AS prompt, b.subject AS subject, b.title AS title
           FROM items i JOIN books b ON b.id = i.book_id
          WHERE b.kind <> 'my' AND (${pairs.map(() => "(i.book_id = ? AND i.no = ?)").join(" OR ")})`,
      )
        .bind(...pairs.flatMap((p2) => [p2[0], Number(p2[1])]))
        .all<{ book_id: string; no: number; prompt: string; subject: string; title: string }>();
      for (const r of found.results) label.set(`${r.book_id}:${r.no}`, { prompt: String(r.prompt), subject: String(r.subject), title: String(r.title) });
    }
    const keyOf = (g: string | null, k: string) => `${g ?? ""}|${k}`;
    const weakBy = new Map<string, Array<{ bookId: string; itemId: string; prompt: string; subject: string; title: string; asked: number; wrongRate: number }>>();
    for (const w of weak.results) {
      const l = label.get(String(w.item_id));
      if (!l) continue;
      const [bookId, itemId] = String(w.item_id).split(":");
      const arr = weakBy.get(keyOf(w.grade, w.klass)) ?? [];
      arr.push({ bookId, itemId, prompt: l.prompt, subject: l.subject, title: l.title, asked: Number(w.asked), wrongRate: 1 - Number(w.correct) / Number(w.asked) });
      weakBy.set(keyOf(w.grade, w.klass), arr);
    }
    return json({
      classes: rows.results.map((r) => ({
        grade: r.grade,
        klass: r.klass,
        students: Number(r.students),
        activeWeek: Number(r.activeWeek),
        inactiveWeek: Number(r.students) - Number(r.activeWeek),
        answersWeek: Number(r.answersWeek),
        // 教科ごとに上位8件まで（漢字・英単語・数学の単元別のワースト）
        weakItems: ["kanji", "english", "math", "my"].flatMap((sub) =>
          (weakBy.get(keyOf(r.grade, r.klass)) ?? [])
            .filter((w) => w.subject === sub)
            .sort((a, b) => b.wrongRate - a.wrongRate || b.asked - a.asked)
            .slice(0, 8),
        ),
      })),
    });
  }

  // ── GET /api/teacher/daily-activity ──
  if (path === "/api/teacher/daily-activity" && method === "GET") {
    if (!session) return fail("auth_required", "ログインが必要です", 401);
    if (session.user.role !== "teacher" && session.user.role !== "admin") return fail("forbidden", "教員権限が必要です", 403);
    if (!(await rateLimit(env, `teacher-daily:${bucketOf(req, session)}`, 10, 60))) return fail("rate_limited", "回数が多すぎます", 429);
    const params = new URL(req.url).searchParams;
    const date = params.get("date") ?? "";
    const grade = params.get("grade") ?? "";
    const klass = params.get("klass") ?? "";
    const schoolNo = params.get("schoolNo") ?? "";
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00.000Z`) : NaN;
    if (!Number.isFinite(parsedDate) || new Date(parsedDate).toISOString().slice(0, 10) !== date ||
        !grade || grade.length > 20 || !klass || klass.length > 40 || schoolNo.length > 40) {
      return fail("invalid_filter", "日付・学年・組を正しく指定してください", 400);
    }

    const studentsQuery = env.DB.prepare(
      `SELECT u.id, u.grade, u.klass, u.school_no,
              COALESCE(d.cnt_self,0) AS cnt_self, COALESCE(d.cnt_choice,0) AS cnt_choice,
              COALESCE(d.cnt_typed,0) AS cnt_typed, COALESCE(d.cnt_ranked,0) AS cnt_ranked,
              COALESCE(d.study_sec,0) AS study_sec
         FROM users u LEFT JOIN daily_log d ON d.user_id=u.id AND d.date=?
        WHERE u.role='student' AND u.status='active' AND u.grade=? AND u.klass=?
        ORDER BY u.school_no`,
    );
    const studentsResult = await studentsQuery.bind(date, grade, klass).all<{
      id: string;
      grade: string;
      klass: string;
      school_no: string | null;
      cnt_self: number;
      cnt_choice: number;
      cnt_typed: number;
      cnt_ranked: number;
      study_sec: number;
    }>();
    const bookRows = await env.DB.prepare(
      `SELECT d.user_id, d.book_id, b.subject, b.title, d.cnt_self, d.cnt_choice,
              d.cnt_typed, d.cnt_ranked, d.study_sec
         FROM daily_book_log d
         JOIN users u ON u.id=d.user_id
         JOIN books b ON b.id=d.book_id
        WHERE d.date=? AND u.role='student' AND u.status='active' AND u.grade=? AND u.klass=? AND b.kind<>'my'
        ORDER BY u.school_no, b.subject, b.title`,
    );
    const booksResult = await bookRows.bind(date, grade, klass).all<{
      user_id: string;
      book_id: string;
      subject: string;
      title: string;
      cnt_self: number;
      cnt_choice: number;
      cnt_typed: number;
      cnt_ranked: number;
      study_sec: number;
    }>();
    const byStudent = new Map<string, typeof booksResult.results>();
    for (const row of booksResult.results) {
      const books = byStudent.get(row.user_id) ?? [];
      books.push(row);
      byStudent.set(row.user_id, books);
    }
    // 番号は学年通し（109）と組内番号（9）を同一視して照合する（仮登録と同じ規則）
    const matchedStudents = schoolNo
      ? studentsResult.results.filter((st) => sameSchoolNo(st.school_no, schoolNo))
      : studentsResult.results;
    const matchedIds = new Set(matchedStudents.map((st) => st.id));
    for (const row of booksResult.results) {
      if (!matchedIds.has(row.user_id)) {
        // 絞り込み対象外の生徒の内訳は返さない
        const list = byStudent.get(row.user_id);
        if (list) list.length = 0;
      }
    }
    const students = matchedStudents.map((student) => {
      const books = byStudent.get(student.id) ?? [];
      const total = {
        answers: Number(student.cnt_self) + Number(student.cnt_choice) + Number(student.cnt_typed),
        cntSelf: Number(student.cnt_self),
        cntChoice: Number(student.cnt_choice),
        cntTyped: Number(student.cnt_typed),
        cntRanked: Number(student.cnt_ranked),
        studySec: Number(student.study_sec),
      };
      return {
        grade: student.grade,
        klass: student.klass,
        schoolNo: student.school_no ?? "",
        total,
        breakdownAvailable: books.length > 0 || total.answers === 0,
        books: books.map((book) => ({
          bookId: book.book_id,
          subject: book.subject,
          title: book.title,
          cntSelf: Number(book.cnt_self),
          cntChoice: Number(book.cnt_choice),
          cntTyped: Number(book.cnt_typed),
          cntRanked: Number(book.cnt_ranked),
          studySec: Number(book.study_sec),
        })),
      };
    });
    for (const part of chunk(studentsResult.results, 40)) {
      await env.DB.batch(
        part.map((student) =>
          env.DB.prepare("INSERT INTO audit_log (id,actor_id,action,target_id,created_at) VALUES (?,?,?,?,?)")
            .bind(uuid(), session.user.id, "teacher_daily_activity", student.id, nowISO()),
        ),
      );
    }
    return json({ date, grade, klass, schoolNo: schoolNo || null, students });
  }

  return fail("not_found", "エンドポイントがありません", 404);
}

// テスト用の内部関数エクスポート
export const __test = { validateEvents, applyEvents, rowToState, computeWeight };
