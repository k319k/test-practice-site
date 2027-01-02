import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { AccountInfo, AppData, AnswerEvent, Book, DailyLog, Direction, itemKey, Notice, ProgressEntry, StudySettings, Subject, UserInfo } from "./lib/types";
import {
  adoptUser,
  bumpDaily,
  enqueue,
  getProgress,
  loadData,
  mergeServerDaily,
  saveData,
  saveSession,
  setProgress,
  clearLocalData,
  sanitizeProgress,
  sanitizeSettings,
  sanitizeStars,
  todayKey,
} from "./lib/store";
import { api, ApiError, clearSession, hasSession, isAppsScript, isNetworkError, type ServerMyTest } from "./lib/api";
import { booksNeedingFetch, loadBooks, mergeServerBooks, normalizeBookSubject } from "./lib/books";
import { useChime, useInterval, useOnline } from "./lib/hooks";
import { applyTheme, loadTheme, saveTheme, watchTheme, type ThemeMode } from "./lib/theme";
import { SetSession } from "./engine/session";
import { toEngineState } from "./lib/quiz";
import { QuizState } from "./lib/quizTypes";
import { bookChoiceCount, resolveChoiceCount } from "./lib/choiceCount";
import { Dialog, DialogContent, DialogTitle } from "./components/ui/dialog";
import { HomeView } from "./views/HomeView";
import { BooksView } from "./views/BooksView";
import { SetupView } from "./views/SetupView";
import { QuizView } from "./views/QuizView";
import { ResultView } from "./views/ResultView";
import { ProgressView } from "./views/ProgressView";
import { DevicesView } from "./views/DevicesView";
import { PersonalEmailView } from "./views/PersonalEmailView";
import { LoginView } from "./views/LoginView";
import { TeacherView } from "./views/TeacherView";
import { ConsentView } from "./views/ConsentView";
import { MyTestsView, type MySaveResult, type MyTestDraft } from "./views/MyTestsView";
import { loadMyTests, MyTest, saveMyTests, toBook } from "./lib/myTests";
import { RankingView } from "./views/RankingView";
import { IconBook, IconChart, IconDevices, IconHome, IconMenu, IconSettings, IconStar, IconTeacher, IconTrophy, IconUser, IconX } from "./components/Icons";
import { parsePath, routePath, routeTitle, type Route } from "./lib/routes";
import { displayName } from "./lib/display";
export type { Route, RouteName } from "./lib/routes";

function fromServerTest(t: ServerMyTest, userId: string): MyTest {
  return {
    id: t.id,
    owner: t.mine ? userId : "shared",
    title: t.title,
    emoji: t.emoji,
    hand: t.hand,
    items: t.items,
    createdAt: t.createdAt ? Date.parse(t.createdAt) || 0 : 0,
    updatedAt: t.updatedAt ? Date.parse(t.updatedAt) || undefined : undefined,
    scope: t.scope,
    author: t.author,
    mine: t.mine,
    server: true,
  };
}

const LOGOUT_PENDING_KEY = "tps:logout-pending";

export function App() {
  // 直リンク（/progress など）で開いたときは URL から画面を決める
  const [route, setRoute] = useState<Route>(() =>
    typeof window === "undefined" ? { name: "home" } : parsePath(window.location.pathname, window.location.search),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"study" | "display">("study");
  // PC の左バーは折りたためる（アイコンだけの表示）。状態はこの端末に保存する
  const [sidenavCollapsed, setSidenavCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem("tps:sidenav") === "collapsed";
    } catch {
      return false;
    }
  });
  const toggleSidenav = () => {
    setSidenavCollapsed((v) => {
      const next = !v;
      try {
        window.localStorage.setItem("tps:sidenav", next ? "collapsed" : "expanded");
      } catch {
        /* 保存できなくても表示は切り替わる */
      }
      return next;
    });
  };
  const [timerSubject, setTimerSubject] = useState<Subject>("kanji");
  const [listOpen, setListOpen] = useState(false);
  const [listFilter, setListFilter] = useState<"all" | "star" | "miss" | "miss2" | "master">("all");
  const [serverBooks, setBooks] = useState<Book[]>([]);
  // 自作テスト（6.5）。ログイン中はサーバの自分の分＋共有分、ゲストはこの端末の分だけ
  const [myTests, setMyTests] = useState<MyTest[]>(() => loadMyTests().filter((t) => t.owner === "guest"));
  const [data, setData] = useState<AppData>(() => loadData());
  const [user, setUser] = useState<UserInfo | null>(null);
  const userId = user?.id ?? null;
  const books = useMemo<Book[]>(() => [...serverBooks, ...myTests.map(toBook)], [serverBooks, myTests]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [noticePopupOpen, setNoticePopupOpen] = useState(false);
  // ログインは画面遷移せず、いまの画面の上にダイアログを出す（/login の直リンクだけはルートで開く）
  const [loginOpen, setLoginOpen] = useState(() => route.name === "login");
  const [bootstrapReady, setBootstrapReady] = useState(false);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  // オフライン表示は「端末の回線」と「通信そのものが届かなかったか」の2つで決める。
  // 以前は 401/429/500 のような「応答が返ってきた失敗」でもオフラインにしていたため、
  // オンラインなのに「オフラインです（未送信 5件）」が出ていた（2026-12-12 再現）。
  const navOnline = useOnline();
  const [netDown, setNetDown] = useState(false);
  const online = navOnline && !netDown;
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);
  const [booting, setBooting] = useState(true);
  const autoSchoolLoginAttempted = useRef(false);
  const autoSchoolLoginSucceeded = useRef(false);
  const [quiz, setQuiz] = useState<QuizState | null>(null);
  // 5問ごとの送信の合図（setState で flush の effect を回す）
  const [flushSignal, setFlushSignal] = useState(0);
  const answeredSinceFlush = useRef(0);
  const [result, setResult] = useState<{ records: QuizState["records"]; bookTitle: string; size: number; bookId: string; itemIds?: string[]; choiceCount?: number; endless?: boolean; timer?: QuizState["timer"] } | null>(null);
  const quizRef = useRef<QuizState | null>(null);
  quizRef.current = quiz;
  const routeRef = useRef<Route>(route);
  routeRef.current = route;
  // 画面テーマ。自動（端末の設定）／ダーク／ライトの3択。既定は自動。端末に保存し、切替は即反映
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  useEffect(() => {
    applyTheme(theme);
    saveTheme(theme);
    // 自動のときだけ、端末側のダーク設定が変わったら追従する
    return watchTheme(theme, () => {
      applyTheme(theme);
    });
  }, [theme]);
  const chime = useChime(data.settings.sound);

  const toastTimer = useRef<number | null>(null);
  const showToast = useCallback((text: string, err = false) => {
    setToast({ text, err });
    // 連続で出すときは前の消去タイマーを止める（新しいトーストが早く消えないように）
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null;
      setToast(null);
    }, 3200);
  }, []);

  const markNoticesRead = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setNotices((current) => current.map((notice) => (ids.includes(notice.id) ? { ...notice, read: true } : notice)));
    if (user) {
      const requests: Array<Promise<{ marked: number }>> = [];
      for (let i = 0; i < ids.length; i += 20) requests.push(api.markNoticesRead(ids.slice(i, i + 20)));
      void Promise.all(requests).catch((e: unknown) => {
        showToast(e instanceof ApiError ? e.message : "お知らせを既読にできませんでした。", true);
      });
    }
  }, [showToast, user]);

  const openNoticePopup = useCallback(() => {
    setNoticePopupOpen(true);
    markNoticesRead(notices.filter((notice) => notice.read !== true).map((notice) => notice.id));
  }, [markNoticesRead, notices]);

  // 自作テストの読み込み。ログイン中はサーバ（自分の分＋公開範囲内の共有分）、ゲストは端末内の分だけ
  useEffect(() => {
    let cancelled = false;
    if (!userId) {
      setMyTests(loadMyTests().filter((t) => t.owner === "guest"));
      return;
    }
    (async () => {
      try {
        const { tests } = await api.myTests();
        const full = await Promise.all(
          tests.map((m) => api.myTest(m.id).then((r) => r.test).catch(() => null)),
        );
        if (cancelled) return;
        setMyTests(
          full
            .filter((t): t is ServerMyTest => t !== null)
            .map((t) => fromServerTest(t, userId)),
        );
      } catch (e) {
        if (!cancelled && e instanceof ApiError && e.status !== 401) showToast(e.message, true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, showToast]);

  const starKey = (bookId: string, itemId: string, dir: Direction) => `${bookId}|${itemId}|${dir}`;
  const toggleStar = useCallback((bookId: string, itemId: string, dir: Direction) => {
    mutate((d) => {
      const k = starKey(bookId, itemId, dir);
      if (d.stars[k]) delete d.stars[k];
      else d.stars[k] = true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mutate = useCallback((fn: (d: AppData) => void, immediate = false) => {    setData((prev) => {
      const next: AppData = {
        ...prev,
        progress: { ...prev.progress },
        daily: { ...prev.daily },
        queue: [...prev.queue],
        settings: { ...prev.settings },
        stars: { ...prev.stars },
      };
      fn(next);
      saveData(next, immediate);
      return next;
    });
  }, []);

  // 画面と URL を同時に切り替える。戻る/進むは popstate、普通の移動は pushState。
  // replace=true は「戻るで元の画面に戻したくない」とき（結果表示・中断など）
  const go = useCallback((r: Route, replace = false) => {
    setRoute(r);
    if (typeof window === "undefined" || isAppsScript()) return;
    const url = routePath(r);
    const current = window.location.pathname + window.location.search;
    if (current !== url) window.history[replace ? "replaceState" : "pushState"]({ appRoute: r.name }, "", url);
  }, []);

  const boot = useCallback(async () => {
    setBootstrapReady(false);
    try {
      // オフライン中にログアウトしたときは、次に通信できた起動でサーバのセッションを
      // 無効にして Cookie を消す（そうしないと再読み込みでログイン状態が戻ってしまう）
      if (localStorage.getItem(LOGOUT_PENDING_KEY) === "1") {
        try {
          await api.logout();
          localStorage.removeItem(LOGOUT_PENDING_KEY);
        } catch {
          /* まだ通信できない。次の起動でもう一度試す */
        }
      }
      if (!autoSchoolLoginAttempted.current) {
        autoSchoolLoginAttempted.current = true;
        if (isAppsScript()) {
          try {
            await api.schoolLogin();
            autoSchoolLoginSucceeded.current = true;
          } catch (e) {
            showToast((e as Error).message, true);
          }
        }
      }
      const res = await api.bootstrap();
      setUser(res.user);
      setNotices(res.notices ?? []);
      setAccount(res.account ?? null);
      setBootstrapReady(true);
      setNetDown(false);
      // D1の教材が同梱版より新しい（先生が編集した）場合と、D1にだけある取り込み教材は
      // サーバーから取り直す。教材APIはログイン必須なので、ログイン済みのときだけ取りに行く
      // （監査で「匿名でも毎ロード10本の401」を指摘）。同梱版と同じ版の本は取得を省く。
      const known = await loadBooks();
      if (res.user) {
        const ids = booksNeedingFetch(known, res.books ?? []);
        const fetched = await Promise.all(
          ids.map((id) => api.book(id).then((r) => normalizeBookSubject(r.book)).catch(() => null)),
        );
        const merge = fetched.filter((b): b is Book => b !== null);
        setBooks(merge.length > 0 ? mergeServerBooks(known, merge) : known);
      } else {
        setBooks(known);
      }
      // 設計書 8.5: 前回と違う利用者なら、前の人の端末内データは送らずに捨てる
      if (res.user) {
        mutate((d) => {
          if (adoptUser(d, res.user!.id)) {
            showToast("前に使った人の端末内データを消しました。", false);
          }
        }, true);
      }
      if (res.progress && res.progress.length > 0) {
        mutate((d) => {
          for (const p of res.progress!) {
            const [asked, correct, err, lastAsked, lastWrong, lastOkDay, okDays, msEma, streak, level, errSeed] = p.v;
            const state: ProgressEntry = {
              asked: Number(asked),
              correct: Number(correct),
              err: Number(err),
              lastAsked: lastAsked === null ? null : Number(lastAsked),
              lastWrong: lastWrong === null ? null : Number(lastWrong),
              lastOkDay: lastOkDay === null ? null : String(lastOkDay),
              okDays: Number(okDays),
              msEma: msEma === null ? null : Number(msEma),
              streak: Number(streak),
              level: Math.min(3, Math.max(0, Number(level))) as ProgressEntry["level"],
              errSeed: errSeed === null ? null : Number(errSeed),
            };
            const cur = d.progress[p.k];
            // 複数端末の加算に負けないよう、回数の多い側を採用
            if (!cur || state.asked > cur.asked) d.progress[p.k] = state;
          }
        });
      }
      if (res.daily && res.daily.length > 0) {
        mutate((d) => mergeServerDaily(d, res.daily!), true);
      }
      if (autoSchoolLoginSucceeded.current && res.user?.status === "active") {
        try {
          const { claims } = await api.claims();
          if (claims.length > 0) {
            go({ name: "devices" }, true);
            showToast("仮アカウントがあります。本人のものを選んで記録を登録してください。");
          }
        } catch (e) {
          showToast((e as Error).message, true);
        }
      }
    } catch (e) {
      if (isNetworkError(e)) setNetDown(true);
    }
  }, [go, mutate, showToast]);

  // 起動
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const loaded = await loadBooks();
        if (!cancelled) setBooks(loaded);
      } catch (e) {
        showToast((e as Error).message, true);
      }
      if (cancelled) return;
      const stale = data.activeSession && Date.now() - data.activeSession.savedAt > 86_400_000;
      if (stale) mutate((d) => (d.activeSession = null), true);
      setBooting(false);
      void boot();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 送信キュー
  const flushing = useRef(false);
  const flush = useCallback(async () => {
    if (flushing.current) return;
    const queued = data.queue;
    if (queued.length === 0 || !hasSession()) return;
    flushing.current = true;
    try {
      // サーバは1回50件まで。未送信が50件を超えても分割して順に送る
      let rest = [...queued];
      while (rest.length > 0) {
        const batch = rest.slice(0, 50);
        try {
          await api.sync(batch);
          const ids = new Set(batch.map((e) => e.eventId));
          rest = rest.filter((e) => !ids.has(e.eventId));
          mutate((d) => {
            d.queue = d.queue.filter((e) => !ids.has(e.eventId));
          }, true);
          setNetDown(false);
        } catch (e) {
          // 教材から消えた項目のイベントは永久に拒否される。キューから外して先へ進める
          if (e instanceof ApiError && e.status === 400 && e.code === "unknown_item") {
            const m = /教材にない項目です:\s*([^/]+)\/(.+)$/.exec(e.message);
            if (m) {
              const dropIds = new Set(
                rest.filter((ev) => ev.bookId === m[1] && String(ev.itemId) === m[2]).map((ev) => ev.eventId),
              );
              if (dropIds.size > 0) {
                rest = rest.filter((ev) => !dropIds.has(ev.eventId));
                mutate((d) => {
                  d.queue = d.queue.filter((ev) => !dropIds.has(ev.eventId));
                }, true);
                continue;
              }
            }
          }
          throw e;
        }
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        // セッション切れ。ログアウト時と同じくアカウント表示・お知らせも消し、
        // 端末側のログイン状態も落として未送信分の再試行ループを止める（キューは残す）
        clearSession();
        setUser(null);
        setAccount(null);
        setNotices([]);
        setNoticePopupOpen(false);
        showToast("ログインの有効期限が切れました。もう一度ログインしてください。", true);
      }
      // fetch 自体が失敗した（回線断・タイムアウト）ときだけオフライン扱い。
      // 429 や 500 は「サーバーには届いて断られた」ので、オンラインのまま次の送信を待つ
      if (isNetworkError(e)) setNetDown(true);
    } finally {
      flushing.current = false;
    }
  }, [data.queue, mutate, showToast]);
  // 回線が戻ったときにすぐ送るための参照。effect の依存から flush を外す
  const flushRef = useRef(flush);
  flushRef.current = flush;

  // 8.3: 画面を閉じるとき（タブを隠すとき）は keepalive で送る。
  // 端末側のキューは消さず、応答が返らない前提でそのまま残す。
  const flushKeepalive = useCallback(() => {
    if (data.queue.length === 0 || !hasSession()) return;
    void api.sync(data.queue.slice(0, 50), { keepalive: true }).catch(() => undefined);
  }, [data.queue]);

  useInterval(() => void flush(), 20_000);

  // 5問ごとの送信の合図
  useEffect(() => {
    if (flushSignal === 0) return;
    void flush();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flushSignal]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushKeepalive();
    };
    window.addEventListener("pagehide", flushKeepalive);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flushKeepalive);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [flushKeepalive]);

  // 回線が戻ったら溜まっている解答をすぐ送る。端末側の online 判定は useOnline が持つ
  useEffect(() => {
    if (!navOnline) return;
    setNetDown(false);
    void flushRef.current();
  }, [navOnline]);

  // ── セット開始 ──
  const startSet = useCallback(
    (
      bookId: string,
      size: number,
      dir: Direction,
      typedEnabled: boolean,
      itemIds?: string[],
      timer?: { workMin: number; breakMin: number; longBreakMin: number },
      deadlinePlan?: { deadline: string; remainingDays: number; quota: number },
      choiceCount?: number,
      endless?: boolean,
    ) => {
      const book = books.find((b) => b.id === bookId);
      if (!book) return;
      const now = Date.now();
      const resolvedChoiceCount = resolveChoiceCount(choiceCount, bookChoiceCount(book));
      // 範囲・苦手で絞られていれば、その項目だけを候補にする（監査6回目・高1）
      const allowed = itemIds && itemIds.length > 0 ? new Set(itemIds) : null;
      const pool = allowed ? book.items.filter((it) => allowed.has(itemKey(it))) : book.items;
      if (pool.length === 0) return;
      const candidates = pool.map((it) => ({
        item: {
          id: itemKey(it),
          prompt: it.prompt,
          answer: it.answer,
          distractors: it.distractors,
          choices: it.choices,
          explanation: it.explanation,
          sentence: it.sentence,
          // reading を省いた教材は、読み（prompt）をそのまま使う
          reading: it.reading ?? it.prompt,
          gen: it.gen,
        },
        state: toEngineState(getProgress(data, book.id, itemKey(it), dir), itemKey(it)),
      }));
      const session = new SetSession({ size, candidates, nowMs: now, typedEnabled, subject: book.subject, dir, hand: book.hand, endless });
      mutate((d) => {
        d.lastBookId = book.id;
        d.settings.dir = dir;
        d.settings.typedEnabled = typedEnabled;
        if (deadlinePlan) {
          const existing = d.deadlinePlans[book.id];
          const samePlan = existing?.deadline === deadlinePlan.deadline && existing?.planDate === todayKey();
          d.deadlinePlans[book.id] = samePlan
            ? {
                ...existing,
                remainingDays: deadlinePlan.remainingDays,
                quota: existing.quota,
              }
            : {
                deadline: deadlinePlan.deadline,
                planDate: todayKey(),
                remainingDays: deadlinePlan.remainingDays,
                quota: deadlinePlan.quota,
                shownNew: 0,
              };
        }
      });
      const setId = crypto.randomUUID();
      setQuiz({
        book,
        setId,
        size,
        dir,
        typedEnabled,
        choiceCount: resolvedChoiceCount,
        endless: !!endless,
        itemIds: allowed ? [...allowed] : undefined,
        session,
        current: session.next(),
        startedAt: now,
        records: [],
        servedIds: [],
        timer,
      });
      setResult(null);
      go({ name: "quiz" });
    },
    [books, data, mutate, go],
  );

  const resume = useCallback(() => {
    const s = data.activeSession;
    if (!s) return;
    const book = books.find((b) => b.id === s.bookId);
    if (!book) {
      // 教材（自作テストなど）が削除されていた場合は、古い「続き」を消して行き止まりにしない
      mutate((d) => (d.activeSession = null), true);
      showToast("前回の教材が見つからなかったため、続きから再開できませんでした", true);
      return;
    }
    const resolvedChoiceCount = resolveChoiceCount(s.choiceCount, bookChoiceCount(book));
    const allowedResume = s.itemIds && s.itemIds.length > 0 ? new Set(s.itemIds) : null;
    const poolResume = allowedResume ? book.items.filter((it) => allowedResume.has(itemKey(it))) : book.items;
    const candidates = poolResume.map((it) => ({
      item: { id: itemKey(it), prompt: it.prompt, answer: it.answer, distractors: it.distractors, choices: it.choices, explanation: it.explanation, sentence: it.sentence, reading: it.reading ?? it.prompt, gen: it.gen },
      state: toEngineState(getProgress(data, book.id, itemKey(it), s.dir), itemKey(it)),
    }));
    const session = new SetSession({ size: s.size, candidates, nowMs: Date.now(), typedEnabled: s.typedEnabled, subject: book.subject, dir: s.dir, hand: book.hand, endless: s.endless });
    session.restore({
      servedIds: s.servedIds,
      retries: s.retries,
      retryCount: s.retryCount,
      extended: s.extended,
      initialServed: Array.isArray(s.servedRetries)
        ? s.servedRetries.length
        : s.records.filter((r) => !r.retry && !r.tooFast).length,
      servedRetries: s.servedRetries,
      current: s.current,
    });
    const current = session.next();
    if (!current) {
      mutate((d) => (d.activeSession = null), true);
      showToast("前回のセットは完了していました");
      return;
    }
    setQuiz({
      book,
      setId: s.setId ?? crypto.randomUUID(),
      size: s.size,
      dir: s.dir,
      typedEnabled: s.typedEnabled,
      choiceCount: resolvedChoiceCount,
      endless: s.endless,
      itemIds: s.itemIds,
      session,
      current,
      startedAt: Date.now(),
      records: s.records.map((r) => ({ ...r, no: Number(r.itemId) })),
      servedIds: s.servedIds,
      timer: s.timer,
    });
    go({ name: "quiz" });
  }, [data, books, mutate, showToast, go]);

  // ── 解答 ──
  const submitAnswer = useCallback(
    (correct: boolean, ms: number, partial = false, skipped = false, tooFast = false) => {
      if (!quiz || !quiz.current) return;
      const problem = quiz.current;
      const state = toEngineState(getProgress(data, quiz.book.id, problem.item.id, quiz.dir), problem.item.id);
      // 設計書 5.7: 1.2秒未満は端末でも無効。学習状態・再出題・成績に入れず、
      // 日次の discarded だけ数える（サーバも同じ判定をする）
      if (tooFast && problem.mode !== "writing") {
        const ev: AnswerEvent = {
          eventId: crypto.randomUUID(),
          setId: quiz.setId,
          bookId: quiz.book.id,
          itemId: problem.item.id,
          dir: quiz.dir,
          mode: problem.mode,
          correct,
          ms,
          retry: problem.retry,
          clientAt: Date.now(),
          ...(problem.seed !== undefined ? { seed: problem.seed } : {}),
        };
        mutate((d) => {
          bumpDaily(d, ev);
          if (quiz.book.subject !== "my") enqueue(d, ev);
        });
        const rec = {
          itemId: problem.item.id,
          no: Number(problem.item.id),
          prompt: problem.prompt,
          answer: problem.answer,
          reading: problem.item.reading,
          mode: problem.mode,
          retry: problem.retry,
          correct,
          ms,
          tooFast: true,
        };
        setQuiz((q) => (q ? { ...q, records: [...q.records, rec] } : q));
        answeredSinceFlush.current += 1;
        if (answeredSinceFlush.current >= 5) {
          answeredSinceFlush.current = 0;
          setFlushSignal((n) => n + 1);
        }
        return;
      }
      const outcome = quiz.session.answer(problem, state, correct, ms, partial, skipped);
      const ev: AnswerEvent = {
        eventId: crypto.randomUUID(),
        setId: quiz.setId,
        bookId: quiz.book.id,
        itemId: problem.item.id,
        dir: quiz.dir,
        mode: problem.mode,
        correct,
        ms,
        retry: problem.retry,
        clientAt: Date.now(),
        ...(problem.seed !== undefined ? { seed: problem.seed } : {}),
      };
      // 6.4: 数学は誤答した種を状態に残す（正解したら消す）。サーバも同じ規則
      const nextState =
        problem.seed !== undefined
          ? { ...outcome.nextState, errSeed: correct ? null : problem.retry ? state.errSeed ?? problem.seed : problem.seed }
          : outcome.nextState;
      mutate((d) => {
        setProgress(d, quiz.book.id, problem.item.id, quiz.dir, nextState);
        bumpDaily(d, ev);
        if (state.asked === 0 && ev.mode !== "writing") {
          const plan = d.deadlinePlans[quiz.book.id];
          if (plan && plan.planDate === todayKey()) plan.shownNew = Math.min(plan.quota, plan.shownNew + 1);
        }
        // 自作テストの記録は端末内だけ。サーバへは送らない（教材が無く拒否されるうえ、ランキング・集計に入れない。4.5）
        if (quiz.book.subject !== "my") enqueue(d, ev);
      });
      const rec = {
        itemId: problem.item.id,
        no: Number(problem.item.id),
        prompt: problem.prompt,
        answer: problem.answer,
        reading: problem.item.reading,
        mode: problem.mode,
        retry: problem.retry,
        correct,
        ms,
      };
      setQuiz((q) =>
        q ? { ...q, records: [...q.records, rec], servedIds: [...q.servedIds, problem.item.id] } : q,
      );
      // 8.3: 5問ごとにまとめて送る（残りはセット終了時と画面を閉じるとき）
      answeredSinceFlush.current += 1;
      if (answeredSinceFlush.current >= 5) {
        answeredSinceFlush.current = 0;
        setFlushSignal((n) => n + 1);
      }
    },
    [quiz, data, mutate],
  );

  const advance = useCallback(() => {
    if (!quiz) return;
    // session.next() は内部状態を進めるので、setState の updater の中で呼ばない
    // （StrictMode で updater が2回呼ばれても問題が飛ばないように、ここで1回だけ進める）
    const next = quiz.session.next();
    setQuiz((q) => (q ? { ...q, current: next, startedAt: Date.now() } : q));
  }, [quiz]);

  // セット終了
  useEffect(() => {
    if (route.name !== "quiz" || !quiz) return;
    if (quiz.current === null && quiz.records.length > 0) {
      setResult({ records: quiz.records, bookTitle: quiz.book.title, size: quiz.size, bookId: quiz.book.id, itemIds: quiz.itemIds, choiceCount: quiz.choiceCount, endless: quiz.endless, timer: quiz.timer });
      go({ name: "result" }, true);
      mutate((d) => (d.activeSession = null), true);
      // 完了したセットを学習中として残さない（結果画面から別画面へ移っても続きに復活させない）
      setQuiz(null);
      answeredSinceFlush.current = 0;
      setFlushSignal((n) => n + 1);
      chime("clear");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiz?.current, route.name]);

  // いま解いているセットを端末に保存する（中断・ブラウザの戻るで共通）
  const saveActiveSession = useCallback(
    (q: QuizState) => {
      if (q.records.length === 0) {
        mutate((d) => (d.activeSession = null), true);
        return;
      }
      const snap = q.session.snapshot();
      const servedCount = q.session.servedCount;
      // 判定表示中（解答済み）なら、その問題を「続きの1問目」として出し直さない
      const answeredCurrent = q.current !== null && servedCount === q.records.length;
      const initialServed = answeredCurrent ? servedCount : Math.max(0, servedCount - 1);
      mutate(
        (d) =>
          (d.activeSession = {
            bookId: q.book.id,
            setId: q.setId,
            size: q.size,
            itemIds: q.itemIds,
            dir: q.dir,
            typedEnabled: q.typedEnabled,
            choiceCount: q.choiceCount,
            endless: q.endless,
            timer: q.timer,
            savedAt: Date.now(),
            servedIds: snap.servedIds,
            servedRetries: snap.servedRetries.slice(0, initialServed),
            // 中断時に表示していた問題（4.2 / V11）
            current: answeredCurrent ? null : snap.current,
            retries: snap.retries,
            retryCount: snap.retryCount,
            extended: snap.extended,
            records: q.records.map((r) => ({
              itemId: r.itemId,
              mode: r.mode,
              retry: r.retry,
              correct: r.correct,
              ms: r.ms,
              prompt: r.prompt,
              answer: r.answer,
              tooFast: r.tooFast,
            })),
          }),
        true,
      );
    },
    [mutate],
  );

  const saveActiveSessionRef = useRef(saveActiveSession);
  saveActiveSessionRef.current = saveActiveSession;
  // タブを閉じる・再読み込みするときも、解いている途中のセットを端末に残す
  useEffect(() => {
    const onLeave = () => {
      const q = quizRef.current;
      if (!q || routeRef.current.name !== "quiz") return;
      saveActiveSessionRef.current(q);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onLeave();
    };
    window.addEventListener("pagehide", onLeave);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onLeave);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const suspend = useCallback(
    (quit = false) => {
      if (!quiz) {
        go({ name: "home" }, true);
        return;
      }
      if (quit || quiz.records.length === 0) {
        mutate((d) => (d.activeSession = null), true);
      } else {
        saveActiveSession(quiz);
      }
      setQuiz(null);
      go({ name: "home" }, true);
      answeredSinceFlush.current = 0;
      setFlushSignal((n) => n + 1);
    },
    [quiz, mutate, go, saveActiveSession],
  );

  const logout = useCallback(async () => {
    let serverLoggedOut = true;
    try {
      await api.logout();
    } catch {
      // オフラインでも端末側は消す。サーバのセッション失効は次の起動で再試行する
      serverLoggedOut = false;
    } finally {
      clearSession();
    }
    try {
      if (serverLoggedOut) localStorage.removeItem(LOGOUT_PENDING_KEY);
      else localStorage.setItem(LOGOUT_PENDING_KEY, "1");
    } catch {
      /* localStorage が使えない環境では無視 */
    }
    setUser(null);
    setAccount(null);
    setNotices([]);
    setNoticePopupOpen(false);
    setBootstrapReady(false);
    // 学習中・結果表示の状態も消す（ログアウト後に前の利用者の問題が残らないように）
    setQuiz(null);
    setResult(null);
    const fresh = clearLocalData();
    setData(fresh);
    saveData(fresh, true);
    showToast("ログアウトしました");
    go({ name: "home" }, true);
  }, [showToast, go]);

  const closeLogin = useCallback(() => {
    setLoginOpen(false);
    if (route.name === "login") go({ name: "home" }, true);
  }, [route.name, go]);

  const navigate = useCallback(
    (r: Route) => {
      // ログインはページを移らず、その場でダイアログを開く
      if (r.name === "login") {
        setLoginOpen(true);
        return;
      }
      if (route.name === "quiz" && r.name !== "quiz") {
        if (!window.confirm("学習中です。中断して移動しますか？（ここまでの解答は保存されます）")) return;
        suspend();
      }
      go(r);
    },
    [route.name, suspend, go],
  );

  // 自作テストの保存・削除。ゲストは端末内、ログイン中はサーバ（6.5）
  const saveMyTest = useCallback(
    async (draft: MyTestDraft): Promise<MySaveResult> => {
      if (!userId) {
        const all = loadMyTests();
        const others = all.filter((t) => t.owner !== "guest");
        const guests = all.filter((t) => t.owner === "guest");
        let nextGuests: MyTest[];
        if (draft.id) {
          if (!guests.some((t) => t.id === draft.id)) return { ok: false, message: "自作テストが見つかりません" };
          nextGuests = guests.map((t) =>
            t.id === draft.id
              ? { ...t, title: draft.title, emoji: draft.emoji, hand: draft.hand, scope: "self" as const, items: draft.items }
              : t,
          );
        } else {
          nextGuests = [
            ...guests,
            {
              id: `my-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              owner: "guest",
              title: draft.title,
              emoji: draft.emoji,
              hand: draft.hand,
              items: draft.items,
              createdAt: Date.now(),
              scope: "self",
              mine: true,
              server: false,
            },
          ];
        }
        saveMyTests([...others, ...nextGuests]);
        setMyTests(nextGuests);
        return { ok: true };
      }
      try {
        const payload = {
          title: draft.title,
          emoji: draft.emoji,
          hand: draft.hand,
          scope: draft.scope,
          items: draft.items.map((it) => ({
            prompt: it.prompt,
            answer: it.answer,
            ...(it.example ? { example: it.example } : {}),
          })),
        };
        const res = draft.id ? await api.updateMyTest(draft.id, payload) : await api.createMyTest(payload);
        const mapped = fromServerTest(res.test, userId);
        setMyTests((prev) => (draft.id ? prev.map((t) => (t.id === mapped.id ? mapped : t)) : [mapped, ...prev]));
        return { ok: true };
      } catch (e) {
        return { ok: false, message: e instanceof ApiError ? e.message : "保存に失敗しました" };
      }
    },
    [userId],
  );

  const deleteMyTest = useCallback(
    async (t: MyTest): Promise<MySaveResult> => {
      if (!userId) {
        const all = loadMyTests();
        const nextGuests = all.filter((x) => x.owner === "guest" && x.id !== t.id);
        saveMyTests([...all.filter((x) => x.owner !== "guest"), ...nextGuests]);
        setMyTests(nextGuests);
        mutate((d) => {
          if (d.activeSession?.bookId === t.id) d.activeSession = null;
        }, true);
        return { ok: true };
      }
      try {
        await api.deleteMyTest(t.id);
        setMyTests((prev) => prev.filter((x) => x.id !== t.id));
        mutate((d) => {
          if (d.activeSession?.bookId === t.id) d.activeSession = null;
        }, true);
        return { ok: true };
      } catch (e) {
        return { ok: false, message: e instanceof ApiError ? e.message : "削除に失敗しました" };
      }
    },
    [userId, mutate],
  );

  // 画面を移ったら先頭から見せる。セット設定を下までスクロールしたまま出題に入ると、
  // 問題文がヘッダーの裏に隠れる（デザイン監査の高1）
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.name]);

  // URL と画面を対応させる。戻る/進むは popstate で受け、移動は go() が履歴に積む。
  // Void のページルーターも popstate を拾って画面を取り替えてしまうので、
  // capture で先に伝播を止め、アプリ側の切替だけにする。
  useEffect(() => {
    if (isAppsScript()) return;
    const stopVoid = (e: PopStateEvent) => e.stopImmediatePropagation();
    const onPop = () => {
      const next = parsePath(window.location.pathname, window.location.search);
      setRoute(next);
      // /quiz や /result の直リンク・戻るは状態を持てないのでホームに寄せる。
      // 画面だけでなく URL もホームにそろえる
      const canonical = routePath(next);
      if (window.location.pathname + window.location.search !== canonical) {
        window.history.replaceState({ appRoute: next.name }, "", canonical);
      }
    };
    // 自分の処理を先に登録し、そのあとで Void のルーターを止める（capture の登録順で走る）
    window.addEventListener("popstate", onPop, true);
    window.addEventListener("popstate", stopVoid, true);
    // 直リンクで URL と画面がずれていたら（/quiz など状態の無い画面）URL を寄せる
    const url = routePath(route);
    if (window.location.pathname + window.location.search !== url) {
      window.history.replaceState({ appRoute: route.name }, "", url);
    }
    return () => {
      window.removeEventListener("popstate", onPop, true);
      window.removeEventListener("popstate", stopVoid, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ブラウザの戻る/進むで出題画面から離れたときも、解いている途中のセットを保存する。
  // （ボタン遷移は suspend() を通るが、popstate は直接 route を変えるため）
  useEffect(() => {
    if (route.name === "quiz" || route.name === "result" || !quiz) return;
    // 完了済み（current が null）のセットは保存しない。中断時だけ続きとして残す
    if (quiz.current === null) mutate((d) => (d.activeSession = null), true);
    else saveActiveSession(quiz);
    setQuiz(null);
    answeredSinceFlush.current = 0;
    setFlushSignal((n) => n + 1);
  }, [route.name, quiz, saveActiveSession]);

  // タブの名前も画面に合わせる（履歴・ブックマークで何の画面か分かるように）
  useEffect(() => {
    document.title = routeTitle(route);
  }, [route]);

  // 戻る/進むで状態を持てない画面（出題中・結果）に来たらホームへ寄せる
  useEffect(() => {
    if (route.name === "quiz" && !quiz) go({ name: "home" }, true);
    else if (route.name === "result" && !result) go({ name: "home" }, true);
  }, [route.name, quiz, result, go]);

  const me = user;
  // 利用規約に同意するまでは学習画面へ進めない（研究への協力は任意。11.5）
  const requireTerms = !!me && !!account && account.termsVersion !== account.termsCurrent;
  const needResearchConsent = me?.role === "student" && !!account && !account.consentAt;
  const needConsent = requireTerms || needResearchConsent;
  const popupNotices = useMemo(() => {
    const seen = new Set<string>();
    return notices.filter((notice) => {
      const key = notice.body.trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [notices]);

  useEffect(() => {
    if (!bootstrapReady || needConsent || route.name === "login") return;
    const unread = notices.filter((notice) => notice.read !== true);
    if (unread.length === 0) return;
    setNoticePopupOpen(true);
    markNoticesRead(unread.map((notice) => notice.id));
  }, [bootstrapReady, markNoticesRead, needConsent, notices, route.name]);
  // 行き先は1つの配列にまとめる。PC はヘッダー下のナビ、スマホは下タブが同じ配列を描く
  const links = useMemo(
    (): Array<{ id: "home" | "progress" | "ranking" | "books" | "devices" | "teacher"; label: string; short?: string; icon: ReactElement }> => [
      { id: "home" as const, label: "ホーム", icon: <IconHome size={18} /> },
      { id: "progress" as const, label: "記録", icon: <IconChart size={18} /> },
      { id: "ranking" as const, label: "ランキング", short: "順位", icon: <IconTrophy size={18} /> },
      { id: "books" as const, label: "教材", icon: <IconBook size={18} /> },
      { id: "devices" as const, label: "端末", icon: <IconDevices size={18} /> },
      ...(me?.role === "teacher" || me?.role === "admin"
        ? [{ id: "teacher" as const, label: "教員", icon: <IconTeacher size={18} /> }]
        : []),
    ],
    [me],
  );
  const nav = links.filter((n) => n.id !== "devices");
  const isCurrent = (id: string) =>
    route.name === id || (id === "home" && route.name === "setup");

  // ── 設定まわり（参照実装 index.html.txt の機能をこの画面に合わせたもの）──
  const updateSetting = <K extends keyof StudySettings>(key: K, value: StudySettings[K]) =>
    mutate((d) => {
      d.settings[key] = value;
    });

  const exportData = () => {
    const payload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      settings: data.settings,
      stars: data.stars,
      progress: data.progress,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "学習データ_バックアップ.json";
    a.click();
    URL.revokeObjectURL(url);
    showToast("バックアップを保存しました");
  };

  const importData = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      void (async () => {
        let parsed: { settings?: unknown; stars?: unknown; progress?: unknown };
        try {
          const raw = JSON.parse(String(reader.result)) as unknown;
          if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("invalid backup");
          parsed = raw;
        } catch {
          showToast("JSON として読めませんでした", true);
          return;
        }
        if (!window.confirm("バックアップを読み込みますか？（いまの設定と学習データに上書きされます）")) return;
        if (userId) {
          // ログイン中はサーバの進捗も消す。端末だけ上書きすると再読み込みで古い進捗が戻る
          try {
            await api.resetProgress();
          } catch (e) {
            showToast(e instanceof ApiError ? e.message : "バックアップを読み込めませんでした。", true);
            return;
          }
        }
        mutate((d) => {
          // 確認文どおり、バックアップ時点の内容で置き換える（現在の余分な記録を残さない）。
          // 壊れた値が混ざっていても画面が落ちないよう、項目ごとに検証して整える
          if (parsed.settings !== undefined) d.settings = sanitizeSettings(parsed.settings);
          d.stars = sanitizeStars(parsed.stars);
          d.progress = sanitizeProgress(parsed.progress);
          // 上書き前に解いていた途中のセット・未送信の解答は残さない
          d.activeSession = null;
          d.queue = [];
        }, true);
        showToast("バックアップを読み込みました");
      })();
    };
    reader.readAsText(file);
  };

  const resetLearning = async () => {
    if (!window.confirm("学習履歴（進捗・要復習の星）を削除して最初からやり直しますか？")) return;
    if (userId) {
      // ログイン中はサーバの進捗も消す。端末だけ消すと再読み込みで元に戻る
      try {
        await api.resetProgress();
      } catch (e) {
        showToast(e instanceof ApiError ? e.message : "学習履歴をリセットできませんでした。", true);
        return;
      }
    }
    mutate((d) => {
      d.progress = {};
      d.stars = {};
      d.activeSession = null;
      d.queue = [];
    }, true);
    showToast("学習データをリセットしました");
  };

  // 問題リストは「いま開いている教材・最後に使った教材」を出す
  const listBook =
    (route.name === "setup" ? books.find((b) => b.id === route.bookId) : undefined) ??
    books.find((b) => b.id === data.lastBookId) ??
    books[0] ??
    null;
  const listDir = data.settings.dir;
  const listRows = useMemo(() => {
    if (!listBook) return [];
    return listBook.items.map((it) => {
      const id = itemKey(it);
      const p = getProgress(data, listBook.id, id, listDir);
      return {
        id,
        item: it,
        starred: !!data.stars[starKey(listBook.id, id, listDir)],
        err: p?.err ?? 0,
        level: p?.level ?? 0,
        asked: p?.asked ?? 0,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listBook, data.progress, data.stars, listDir]);

  const filteredRows = listRows.filter((r) => {
    if (listFilter === "star") return r.starred;
    if (listFilter === "miss") return r.err >= 1;
    if (listFilter === "miss2") return r.err >= 2;
    if (listFilter === "master") return r.level >= 3;
    return true;
  });

  const startFocused = () => {
    if (!listBook || filteredRows.length === 0) return;
    const ids = filteredRows.map((r) => r.id);
    setListOpen(false);
    startSet(listBook.id, Math.min(20, Math.max(5, ids.length)), listDir, data.settings.typedEnabled, ids);
    showToast("集中学習を開始しました");
  };

  const sidenavStatusText =
    data.queue.length > 0
      ? `同期待ち ${data.queue.length}件（自動保存済み）`
      : online
        ? "オンライン"
        : "オフライン（自動で送信します）";

  return (
    <div className={`app${route.name === "quiz" ? " app-quiz" : ""}${sidenavCollapsed ? " sidenav-collapsed" : ""}`}>
      {/* PC（1024px 以上）はヘッダーを左のバーへ移す。タイトル・行き先・アカウント・設定を
          すべてバーの中に置き、ヘッダーはその幅では隠す（styles.css）。
          スマホの下タブ・タブレットのヘッダーと同じ配列を描く */}
      <aside className="sidenav" id="sidenav" aria-label="メニュー">
        <div className="sidenav-inner">
          <div className="sidenav-head">
            <button
              type="button"
              className="icon-btn sidenav-toggle"
              aria-label={sidenavCollapsed ? "メニューを広げる" : "メニューを折りたたむ"}
              aria-expanded={!sidenavCollapsed}
              aria-controls="sidenav"
              title={sidenavCollapsed ? "メニューを広げる" : "メニューを折りたたむ"}
              onClick={toggleSidenav}
            >
              <IconMenu />
            </button>
            <span className="sidenav-title">テスト等練習サイト</span>
          </div>
          <nav className="sidenav-nav" aria-label="主要メニュー">
            {links.map((n) => (
              <button
                key={n.id}
                className="sidenav-link"
                aria-current={isCurrent(n.id) ? "page" : undefined}
                title={sidenavCollapsed ? n.label : undefined}
                onClick={() => navigate({ name: n.id })}
              >
                <span className="sidenav-ico" aria-hidden>{n.icon}</span>
                <span className="sidenav-text">{n.label}</span>
              </button>
            ))}
          </nav>
          <div className="sidenav-foot">
            {/* 端末の状態はこの1行にまとめる。フッターにも出すと散らばる（指摘） */}
            <span
              className={`sidenav-status ${data.queue.length > 0 ? "has-queue" : ""}`}
              role="status"
              data-online={online ? "true" : "false"}
              title={sidenavCollapsed ? sidenavStatusText : data.queue.length > 0 ? "端末に保存済みです。つながると自動で送ります" : undefined}
            >
              <span className="sidenav-status-text">{sidenavStatusText}</span>
            </span>
            <div className="sidenav-foot-row">
              {me ? (
                <button className="sidenav-user" title="アカウントと端末" onClick={() => navigate({ name: "devices" })}>
                  <IconUser size={16} />
                  <span className="sidenav-text">
                    {displayName(me)}
                    <span className="topbar-user-suffix"> さん</span>
                  </span>
                </button>
              ) : (
                <button className="sidenav-login" title={sidenavCollapsed ? "ログイン" : undefined} onClick={() => navigate({ name: "login" })}>
                  <IconUser size={16} />
                  <span className="sidenav-text">ログイン</span>
                </button>
              )}
              <button
                className="icon-btn"
                aria-label="設定"
                aria-current={settingsOpen ? "page" : undefined}
                title="設定"
                onClick={() => setSettingsOpen(true)}
              >
                <IconSettings />
              </button>
            </div>
          </div>
        </div>
      </aside>

      <main>
        {needConsent && account ? (
          <ConsentView
            account={account}
            userName={me?.name ?? ""}
            requireTerms={requireTerms}
            askResearch={me?.role === "student"}
            onAccepted={(acc) => setAccount(acc)}
            onLogout={() => void logout()}
          />
        ) : (
        <>
        {(route.name === "home" || route.name === "login") && (
          <HomeView
            books={books}
            data={data}
            user={me}
            notices={notices}
            online={online}
            queueCount={data.queue.length}
            booting={booting}
            onOpenBook={(id) => navigate({ name: "setup", bookId: id })}
            onResume={resume}
            onNavigate={navigate}
            onOpenNotices={openNoticePopup}
          />
        )}

        {route.name === "setup" && (
          <SetupView
            book={books.find((b) => b.id === route.bookId) ?? null}
            data={data}
            onOpenQuestionList={() => setListOpen(true)}
            onStart={startSet}
            onBack={() => navigate({ name: "home" })}
          />
        )}

        {route.name === "quiz" && quiz && (
          <QuizView
            quiz={quiz}
            data={data}
            settings={data.settings}
            settingsOpen={settingsOpen}
            starred={!!data.stars[starKey(quiz.book.id, quiz.current?.item.id ?? "", quiz.dir)]}
            onToggleStar={() => {
              if (quiz.current) toggleStar(quiz.book.id, quiz.current.item.id, quiz.dir);
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onSubmit={submitAnswer}
            onNext={advance}
            onSuspend={() => {
              if (window.confirm("中断してホームへ戻りますか？（続きから再開できます）")) suspend();
            }}
            onFinish={() => {
              setResult({ records: quiz.records, bookTitle: quiz.book.title, size: quiz.size, bookId: quiz.book.id, itemIds: quiz.itemIds, choiceCount: quiz.choiceCount, endless: quiz.endless, timer: quiz.timer });
              go({ name: "result" }, true);
              mutate((d) => (d.activeSession = null), true);
              setQuiz(null);
              // セット終了時に未送信の解答をすぐ送る
              setFlushSignal((n) => n + 1);
            }}
          />
        )}

        {route.name === "result" && result && (
          <ResultView
            result={result}
            onHome={() => {
              setQuiz(null);
              navigate({ name: "home" });
            }}
            onAgain={() => {
              const size = result.size;
              const book = books.find((b) => b.id === result.bookId);
              setQuiz(null);
              if (book) startSet(book.id, size, data.settings.dir, data.settings.typedEnabled, result.itemIds, result.timer, undefined, result.choiceCount, result.endless);
            }}
            onWeak={() => {
              setQuiz(null);
              navigate({ name: "progress" });
            }}
          />
        )}

        {route.name === "mytests" && (
          <MyTestsView
            tests={myTests}
            user={user}
            onSave={saveMyTest}
            onDelete={deleteMyTest}
            onStart={(id) => navigate({ name: "setup", bookId: id })}
            toast={showToast}
          />
        )}

        {route.name === "books" && (
          <BooksView books={books} onOpenBook={(id) => navigate({ name: "setup", bookId: id })} />
        )}
        {route.name === "progress" && <ProgressView books={books} data={data} onOpenBook={(id) => navigate({ name: "setup", bookId: id })} />}

        {route.name === "devices" && (
          <DevicesView
            user={me}
            account={account}
            onAccountChange={setAccount}
            onUserPatch={(patch) => setUser((u) => (u ? { ...u, ...patch } : u))}
            onDeleted={() => {
              clearSession();
              setUser(null);
              setAccount(null);
              setNotices([]);
              setNoticePopupOpen(false);
              setQuiz(null);
              setResult(null);
              const fresh = clearLocalData();
              setData(fresh);
              saveData(fresh, true);
              showToast("アカウントと学習記録を削除しました");
              go({ name: "home" }, true);
            }}
            data={data}
            online={online}
            onClearLocal={() => {
              if (!window.confirm("この端末に保存した未送信の解答と学習中データを消します。よろしいですか？")) return;
              mutate((d) => {
                d.queue = [];
                d.activeSession = null;
              }, true);
              showToast("端末内のデータを消しました");
            }}
            onExportBackup={exportData}
            onImportBackup={importData}
            onResetLearning={resetLearning}
            onLogout={() => void logout()}
            onLogin={() => navigate({ name: "login" })}
            onOpenEmailRegister={() => navigate({ name: "email" })}
          />
        )}

        {route.name === "email" && (
          <PersonalEmailView
            user={me}
            onBack={() => navigate({ name: "devices" })}
            onLogin={() => navigate({ name: "login" })}
          />
        )}

        {route.name === "teacher" && (me?.role === "teacher" || me?.role === "admin") && <TeacherView role={me.role} books={books} />}
        {route.name === "teacher" && me?.role !== "teacher" && me?.role !== "admin" && (
          <div className="page page-narrow">
            <div className="panel" id="teacher-forbidden" style={{ marginTop: 24 }}>
              <div className="kicker">教員・管理者</div>
              <h1>教員・管理者だけが使えます</h1>
              <p className="small muted">この画面は学校の先生か管理者のアカウントでログインしたときだけ開けます。</p>
              <button className="btn" style={{ marginTop: 14 }} onClick={() => navigate({ name: "home" })}>ホームへ戻る</button>
            </div>
          </div>
        )}

        {route.name === "ranking" && (
          <RankingView
            online={online}
            user={me}
            localDaily={data.daily}
            onBack={() => navigate({ name: "home" })}
            onLogin={() => navigate({ name: "login" })}
          />
        )}
        </>
        )}
      </main>

      <Dialog
        open={loginOpen}
        onOpenChange={(open) => {
          if (!open) closeLogin();
        }}
      >
        <DialogContent className="sheet-panel login-dialog" overlayClassName="sheet-backdrop" showCloseButton={false} aria-label="ログイン・登録">
          <div className="sheet-head">
            <DialogTitle className="text-base leading-[1.65] font-bold">ログイン・登録</DialogTitle>
            <button className="icon-btn" aria-label="閉じる" onClick={closeLogin}>
              <IconX />
            </button>
          </div>
          <div className="sheet-body login-dialog-body">
            <LoginView
              onSuccess={(u) => {
                // 新しいログインでセッション Cookie が入れ替わったので、前回のログアウト再試行は不要
                try {
                  localStorage.removeItem(LOGOUT_PENDING_KEY);
                } catch {
                  /* ignore */
                }
                setUser(u);
                void boot();
                closeLogin();
              }}
              onGuest={closeLogin}
            />
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={noticePopupOpen} onOpenChange={setNoticePopupOpen}>
        <DialogContent className="sheet-panel notice-popup" overlayClassName="sheet-backdrop" showCloseButton={false} aria-label="お知らせ">
          <div className="sheet-head">
            <DialogTitle className="text-base leading-[1.65] font-bold">お知らせ</DialogTitle>
            <button className="icon-btn" aria-label="閉じる" onClick={() => setNoticePopupOpen(false)}>
              <IconX />
            </button>
          </div>
          <div className="sheet-body">
            {popupNotices.length === 0 ? (
              <p className="small muted">お知らせはありません。</p>
            ) : (
              <ul className="notice-list">
                {popupNotices.map((notice) => (
                  <li key={notice.id} className={notice.importance === "important" ? "important" : undefined}>
                    <div className="notice-item-head">
                      {notice.importance === "important" && <span className="chip important">重要</span>}
                      <b>{notice.title ?? notice.author}</b>
                      <span className="tiny muted">{notice.author}・{notice.createdAt.slice(0, 10)}</span>
                    </div>
                    <p>{notice.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", padding: "0 20px 18px" }}>
            <button className="btn" onClick={() => setNoticePopupOpen(false)}>閉じる</button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 端末の状態はサイドバー（1024px以上）に出す。狭い画面だけ下に1行残す。
          サイト名はヘッダーとサイドバーにあり、ここに繰り返さない */}
      <footer className="footer">
        <span className="footer-status" data-online={online ? "true" : "false"}>
          {online ? "オンライン" : "オフライン（つながったら自動で送信します）"}
        </span>
      </footer>

      {/* スマホだけの下タブ。参照には無いが、ヘッダーからタブを外したぶんの行き先をここに置く。
          学習中は出さない（判定帯の「次へ」と重なって押せなくなる） */}
      <nav className="tabbar" aria-label="主要メニュー" hidden={route.name === "quiz"}>
        {links.map((n) => (
          <button
            key={n.id}
            className="tab"
            aria-current={isCurrent(n.id) ? "page" : undefined}
            onClick={() => navigate({ name: n.id })}
          >
            {n.icon}
            <span>{n.short ?? n.label}</span>
          </button>
        ))}
        {!me && (
          <button className="tab" onClick={() => setLoginOpen(true)}>
            <IconUser size={18} />
            <span>ログイン</span>
          </button>
        )}
        <button className="tab" aria-current={settingsOpen ? "page" : undefined} onClick={() => setSettingsOpen(true)}>
          <IconSettings />
          <span>設定</span>
        </button>
      </nav>

      {/* 設定シート。参照は右上の歯車から開くモーダル。ここも同じ形にする。
          開閉・Esc・背景クリック・フォーカス戻しは shadcn の Dialog（Radix）に任せる */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent
          className="sheet-panel"
          overlayClassName="sheet-backdrop"
          showCloseButton={false}
          aria-label="設定"
          aria-describedby={undefined}
        >
          <div className="sheet-head">
            <DialogTitle className="text-base leading-[1.65] font-bold">設定</DialogTitle>
            <button className="icon-btn" aria-label="閉じる" onClick={() => setSettingsOpen(false)}>
              <IconX />
            </button>
          </div>
          <div className="sheet-tabs" role="tablist" aria-label="設定の種類">
            {(
              [
                { id: "study" as const, label: "学習・回答" },
                { id: "display" as const, label: "画面・音声" },
              ]
            ).map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={settingsTab === t.id}
                className={`sheet-tab${settingsTab === t.id ? " on" : ""}`}
                onClick={() => setSettingsTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="sheet-body">
            {settingsTab === "study" && (
              <div className="set-list">
                <div className="set-sep">出題・回答</div>
                <SetRow
                  title="手書きキャンバス"
                  note="漢字は書いてから自己採点、数学は計算用のメモ（採点しません）"
                  pressed={data.settings.showCanvas}
                  onPress={() => updateSetting("showCanvas", !data.settings.showCanvas)}
                />
                <SetRow
                  title="キーボード入力"
                  note="入力式の選択肢を出します"
                  pressed={data.settings.typedEnabled}
                  onPress={() => updateSetting("typedEnabled", !data.settings.typedEnabled)}
                />
                <SetRow
                  title="出題の反転"
                  note="答えから問題を出します（読み ↔ 書き）"
                  pressed={data.settings.dir === "rev"}
                  onPress={() => updateSetting("dir", data.settings.dir === "rev" ? "fwd" : "rev")}
                />
                <div className="set-sep">タイマー</div>
                <div className="set-row col">
                  <span className="set-row-title">タイマー学習の時間</span>
                  <div className="seg mini" role="group" aria-label="タイマー設定の教科" style={{ marginBottom: 8 }}>
                    {([
                      ["kanji", "漢字"],
                      ["english", "英単語"],
                      ["math", "数学"],
                      ["my", "自作"],
                    ] as const).map(([id, label]) => (
                      <button key={id} aria-pressed={timerSubject === id} onClick={() => setTimerSubject(id)}>{label}</button>
                    ))}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
                    {(
                      [
                        { key: "workMin" as const, label: "学習", max: 120 },
                        { key: "breakMin" as const, label: "休憩", max: 30 },
                        { key: "longBreakMin" as const, label: "長い休憩", max: 60 },
                      ]
                    ).map((field) => (
                      <label key={field.key} className="small" style={{ display: "grid", gap: 4 }}>
                        {field.label}
                        <TimerNumberInput
                          key={`${timerSubject}:${field.key}`}
                          value={
                            data.settings.timerBySubject[timerSubject]?.[field.key]
                            ?? (field.key === "workMin"
                              ? data.settings.timerWorkMin
                              : field.key === "breakMin"
                                ? data.settings.timerBreakMin
                                : data.settings.timerLongBreakMin)
                          }
                          min={1}
                          max={field.max}
                          onCommit={(n) => {
                            mutate((d) => {
                              const defaults = d.settings.timerBySubject[timerSubject] ?? {
                                workMin: d.settings.timerWorkMin,
                                breakMin: d.settings.timerBreakMin,
                                longBreakMin: d.settings.timerLongBreakMin,
                              };
                              d.settings.timerBySubject = {
                                ...d.settings.timerBySubject,
                                [timerSubject]: {
                                  ...defaults,
                                  [field.key]: Math.min(field.max, Math.max(1, n)),
                                },
                              };
                            });
                          }}
                        />
                      </label>
                    ))}
                  </div>
                </div>
                <div className="set-sep">聞き取り</div>
                <SetRow
                  title="聞き取り練習モード"
                  note="入力式のときにマイクを出します（対応端末のみ）"
                  pressed={data.settings.dictation}
                  onPress={() => updateSetting("dictation", !data.settings.dictation)}
                />
              </div>
            )}

            {settingsTab === "display" && (
              <div className="set-list">
                <div className="set-sep">画面</div>
                <div className="sheet-group">
                  <span className="label">画面テーマ</span>
                  <div className="theme-choice" role="group" aria-label="画面テーマ">
                    {(
                      [
                        { id: "auto" as const, label: "自動", note: "端末の設定に合わせる" },
                        { id: "dark" as const, label: "ダーク", note: "暗い背景" },
                        { id: "light" as const, label: "ライト", note: "明るい背景" },
                      ] satisfies Array<{ id: ThemeMode; label: string; note: string }>
                    ).map((t) => (
                      <button
                        key={t.id}
                        className="theme-opt"
                        aria-pressed={theme === t.id}
                        onClick={() => setTheme(t.id)}
                      >
                        <span className="theme-opt-label">{t.label}</span>
                        <span className="theme-opt-note">{t.note}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="set-row col">
                  <span className="set-row-title">問題と答えの大きさ</span>
                  <div className="seg mini" role="group" aria-label="問題と答えの大きさ">
                    {[0.6, 0.8, 1, 1.2, 1.4].map((v) => (
                      <button key={v} aria-pressed={data.settings.scale === v} onClick={() => updateSetting("scale", v)}>
                        {Math.round(v * 100)}%
                      </button>
                    ))}
                  </div>
                </div>
                <div className="set-row col">
                  <span className="set-row-title">問題文の文字サイズ</span>
                  <div className="seg mini" role="group" aria-label="問題文の文字サイズ">
                    {["極小", "小", "中", "大", "特大"].map((label, i) => (
                      <button key={label} aria-pressed={data.settings.qSize === i} onClick={() => updateSetting("qSize", i)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="set-row col">
                  <span className="set-row-title">選択肢の大きさ</span>
                  <div className="seg mini" role="group" aria-label="選択肢の大きさ">
                    {["極小", "小", "中", "大", "特大"].map((label, i) => (
                      <button key={label} aria-pressed={data.settings.cSize === i} onClick={() => updateSetting("cSize", i)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="set-row col">
                  <span className="set-row-title">手書きの置き方</span>
                  <div className="seg mini" role="group" aria-label="手書きの置き方">
                    {(
                      [
                        { id: "auto" as const, label: "自動" },
                        { id: "left" as const, label: "左" },
                        { id: "overlay" as const, label: "真ん中" },
                        { id: "right" as const, label: "右" },
                      ]
                    ).map((c) => (
                      <button key={c.id} aria-pressed={data.settings.canvasPosition === c.id} onClick={() => updateSetting("canvasPosition", c.id)}>
                        {c.label}
                      </button>
                    ))}
                  </div>
                  <span className="tiny muted">自動は、数学の計算メモを広い画面で右に並べます（漢字は真ん中）。左・右は広い画面のときだけ横に並びます</span>
                </div>
                <div className="set-row col">
                  <span className="set-row-title">答えの文字サイズ</span>
                  <div className="seg mini" role="group" aria-label="答えの文字サイズ">
                    {["極小", "小", "中", "大", "特大"].map((label, i) => (
                      <button key={label} aria-pressed={data.settings.aSize === i} onClick={() => updateSetting("aSize", i)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="set-sep">音声</div>
                <SetRow
                  title="正解時の音"
                  note="正解したときに効果音を鳴らします"
                  pressed={data.settings.sound}
                  onPress={() => updateSetting("sound", !data.settings.sound)}
                />
                <SetRow
                  title="自動音声読み上げ"
                  note="答えが出たときに読み上げます"
                  pressed={data.settings.autoSpeak}
                  onPress={() => updateSetting("autoSpeak", !data.settings.autoSpeak)}
                />
                <SetRow
                  title="読み上げボタン"
                  note="答えの横にスピーカーを出します"
                  pressed={data.settings.speakButton}
                  onPress={() => updateSetting("speakButton", !data.settings.speakButton)}
                />
                <SetRow
                  title="キーボードで読み上げ"
                  note="Space で読み上げ、Enter で次へ"
                  pressed={data.settings.keyboardSpeak}
                  onPress={() => updateSetting("keyboardSpeak", !data.settings.keyboardSpeak)}
                />
                <div className="set-row col">
                  <span className="set-row-title">読み上げの速さ</span>
                  <div className="seg mini" role="group" aria-label="読み上げの速さ">
                    {["遅め", "少し遅め", "標準"].map((label, i) => (
                      <button key={label} aria-pressed={data.settings.rateIndex === i} onClick={() => updateSetting("rateIndex", i)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
          {me && (
            <div className="sheet-foot">
              <div className="sheet-links">
                {(me.role === "teacher" || me.role === "admin") && (
                  <button
                    type="button"
                    className="sheet-link"
                    onClick={() => {
                      setSettingsOpen(false);
                      navigate({ name: "teacher" });
                    }}
                  >
                    <IconTeacher size={18} />
                    <span>教員・管理者画面</span>
                  </button>
                )}
                <button
                  type="button"
                  className="sheet-link danger"
                  onClick={() => {
                    setSettingsOpen(false);
                    void logout();
                  }}
                >
                  <span>ログアウト</span>
                </button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 問題リスト。参照実装の「問題リスト表示」を、この画面のダイアログにしたもの。
          しぼり込み＋星＋その場で集中学習 */}
      <Dialog open={listOpen} onOpenChange={setListOpen}>
        <DialogContent
          className="sheet-panel list-panel"
          overlayClassName="sheet-backdrop"
          showCloseButton={false}
          aria-label="問題リスト"
          aria-describedby={undefined}
        >
          <div className="sheet-head">
            <DialogTitle className="text-base leading-[1.65] font-bold">
              問題リスト{listBook ? `（${listBook.title}）` : ""}
            </DialogTitle>
            <button className="icon-btn" aria-label="閉じる" onClick={() => setListOpen(false)}>
              <IconX />
            </button>
          </div>
          <div className="list-filter">
            <div className="seg mini" role="group" aria-label="しぼり込み">
              {(
                [
                  { id: "all" as const, label: "すべて" },
                  { id: "star" as const, label: "要復習" },
                  { id: "miss" as const, label: "1回ミス" },
                  { id: "miss2" as const, label: "2回以上" },
                  { id: "master" as const, label: "マスター" },
                ]
              ).map((f) => (
                <button key={f.id} aria-pressed={listFilter === f.id} onClick={() => setListFilter(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
            <span className="tiny muted">{filteredRows.length} / {listRows.length} 問</span>
          </div>
          <div className="list-rows">
            {filteredRows.map((r) => (
              <div className="list-row" key={r.id}>
                <button
                  className={`list-star${r.starred ? " on" : ""}`}
                  aria-pressed={r.starred}
                  aria-label={r.starred ? "要復習から外す" : "要復習に登録"}
                  onClick={() => {
                    if (listBook) toggleStar(listBook.id, r.id, listDir);
                  }}
                >
                  <IconStar size={16} />
                </button>
                <div className="list-text">
                  <span className="list-q">{r.item.prompt}</span>
                  <span className="list-a">{r.item.answer}</span>
                </div>
                <span className={`list-badge lv${r.level}`}>{r.level >= 3 ? "マスター" : r.err >= 1 ? `ミス${r.err}` : r.asked === 0 ? "未出題" : "OK"}</span>
              </div>
            ))}
            {filteredRows.length === 0 && <p className="small muted" style={{ padding: "16px 0" }}>条件に合う問題はありません。</p>}
          </div>
          <div className="list-foot">
            <button className="btn primary block" onClick={startFocused} disabled={filteredRows.length === 0}>
              この{filteredRows.length}問で集中学習
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {toast && (
        <div className={`toast ${toast.err ? "err" : ""}`} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}

/** 設定の1行。右にオン/オフのスイッチを置く */
function SetRow({
  title,
  note,
  pressed,
  onPress,
}: {
  title: string;
  note?: string;
  pressed: boolean;
  onPress: () => void;
}) {
  return (
    <div className="set-row">
      <div className="set-row-text">
        <span className="set-row-title">{title}</span>
        {note && <span className="set-row-note">{note}</span>}
      </div>
      <button
        className="switch"
        role="switch"
        aria-checked={pressed}
        aria-label={title}
        onClick={onPress}
      >
        <span className="knob" />
      </button>
    </div>
  );
}

/**
 * 設定のタイマー分数入力。
 * 数字を消して空にした瞬間に 1 へ丸められて打ち直せなくなるため、入力中は下書きを持ち、
 * 有効な数字のときだけ保存する（空欄・範囲外は blur で丸める）。
 */
function TimerNumberInput({
  value,
  min,
  max,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  onCommit: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));
  return (
    <input
      className="input num"
      type="number"
      min={min}
      max={max}
      value={draft ?? String(value)}
      onChange={(e) => {
        const raw = e.currentTarget.value;
        setDraft(raw);
        if (raw === "") return;
        const n = Number(raw);
        if (Number.isFinite(n) && n >= min) onCommit(clamp(n));
      }}
      onBlur={() => {
        if (draft !== null && draft !== "") {
          const n = Number(draft);
          if (Number.isFinite(n)) onCommit(clamp(n));
        }
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}
