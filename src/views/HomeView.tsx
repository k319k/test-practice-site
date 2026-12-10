import { useMemo } from "react";
import { AppData, Book, Notice, UserInfo } from "../lib/types";
import { bookCount, bookShortTitle, subjectLabel } from "../lib/books";
import { countWeak, periodCount, streakDays, todayKey } from "../lib/store";

interface Props {
  books: Book[];
  data: AppData;
  user: UserInfo | null;
  notices: Notice[];
  online: boolean;
  queueCount: number;
  booting: boolean;
  onOpenBook: (id: string) => void;
  onResume: () => void;
  onNavigate: (r: { name: "progress" | "ranking" | "login" }) => void;
  onDismissNotices: () => void;
}

export function HomeView({ books, data, user, notices, online, queueCount, booting, onOpenBook, onResume, onNavigate, onDismissNotices }: Props) {
  const streak = streakDays(data);
  const week = periodCount(data, 7);
  const today = data.daily[todayKey()];
  const todayCount = today ? today.cntChoice + today.cntTyped + today.cntSelf : 0;
  const goal = 10;
  const lastBook = books.find((b) => b.id === (data.activeSession?.bookId ?? data.lastBookId)) ?? books[0];
  const session = data.activeSession;

  // 同じ本文の通知は1件にまとめる（教材の再取込で同一文が並ぶのを防ぐ）
  const dedupedNotices = useMemo(() => {
    const seen = new Set<string>();
    return notices.filter((n) => {
      const key = n.body.trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [notices]);

  const recentBooks = useMemo(() => {
    const kanji = books.filter((b) => b.subject === "kanji");
    const others = books.filter((b) => b.subject !== "kanji");
    return [...others, ...kanji];
  }, [books]);

  const squares = useMemo(() => {
    const out: Array<{ key: string; on: boolean; today: boolean }> = [];
    const cursor = new Date();
    for (let i = 27; i >= 0; i--) {
      const d = new Date(cursor);
      d.setDate(d.getDate() - i);
      const key = todayKey(d.getTime());
      const log = data.daily[key];
      const n = log ? log.cntChoice + log.cntTyped + log.cntSelf : 0;
      out.push({ key, on: n > 0, today: i === 0 });
    }
    return out;
  }, [data.daily]);

  return (
    <div className="page">
      <div className="home-head">
        <div>
          <div className="kicker">きょうの練習</div>
          <h1>{greeting()}{user ? `、${user.nickname ?? user.name}さん` : "。ゲストです"}</h1>
        </div>
        {!user && (
          <button className="btn ghost" onClick={() => onNavigate({ name: "login" })}>
            ログイン
          </button>
        )}
      </div>
      <p className="lede" style={{ marginTop: 4 }}>
        {booting
          ? "読み込み中です。"
          : session
            ? "前回の続きが残っています。1セットだけ、続けましょう。"
            : "1セット5〜20問。直前の誤答は、同じセットの中でまた出ます。"}
      </p>

      {!online && (
        <div className="notice" style={{ marginTop: 12 }}>
          オフラインです。解答はこの端末に保存され、つながったときにまとめて送信します。
          {queueCount > 0 && `（未送信 ${queueCount}件）`}
        </div>
      )}

      {/* お知らせは1件だけ（DESIGN.md §7）。2件目以降は「記録」側で読む */}
      {dedupedNotices.slice(0, 1).map((n) => (
        <div className="notice notice-announce" key={n.id} style={{ marginTop: 10 }}>
          <b>{n.author}</b>　{n.body}
          <button className="btn-link small tap" style={{ marginLeft: 10 }} onClick={onDismissNotices}>
            閉じる
          </button>
        </div>
      ))}

      <div className="home-grid">
        {session && lastBook ? (
          <section className="resume" aria-label="続きから" style={{ marginTop: 12 }}>
            <div className="kicker">中断したセット</div>
            <h2>{lastBook.title}</h2>
            <div className="resume-meta">
              <span><b className="num">{session.records.filter((r) => !r.retry).length}</b> / {session.size}問 解答済み</span>
              <span>{session.dir === "rev" ? "逆向き" : "通常"}・{session.typedEnabled ? "入力あり" : "選択のみ"}</span>
            </div>
            <span className="btn block big" onClick={onResume} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onResume()}>
              続けて学習する
            </span>
            <p className="tiny muted" style={{ marginTop: 8, marginBottom: 0 }}>中断したセットは1日で破棄されます。</p>
          </section>
        ) : (
          <section className="resume" aria-label="はじめる" style={{ marginTop: 12 }}>
            <div className="kicker">すぐ始める</div>
            <h2>{lastBook ? `${bookShortTitle(lastBook)} を10問` : "教科を選んでください"}</h2>
            <div className="resume-meta">
              <span><b className="num">10</b> 問</span>
              <span>{lastBook ? subjectLabel(lastBook.subject) : "—"}</span>
              <span>標準セット</span>
            </div>
            <button className="btn block big" onClick={() => lastBook && onOpenBook(lastBook.id)} disabled={!lastBook}>
              続けて学習する
            </button>
          </section>
        )}

        <div className="stat-strip">
          <div className="stat">
            <div className="k">今日</div>
            <div className="v num">{todayCount}<span className="u">問</span></div>
          </div>
          <div className="stat">
            <div className="k">連続</div>
            <div className="v num">{streak}<span className="u">日</span></div>
          </div>
          <div className="stat">
            <div className="k">今週</div>
            <div className="v num">{week.days}<span className="u">日</span></div>
          </div>
        </div>

        <div className="panel">
          <div className="tiny" style={{ letterSpacing: "0.1em", color: "var(--ink-faint)" }}>直近28日</div>
          <div className="streak-squares" aria-hidden>
            {squares.map((s) => (
              <span key={s.key} className={`sq ${s.on ? "on" : ""} ${s.today ? "today" : ""}`} title={s.key} />
            ))}
          </div>
          <div className="small muted" style={{ marginTop: 10 }}>
            今日の目標 {goal}問 ・ {Math.min(todayCount, goal)}/{goal}
          </div>
          <div className="meter" style={{ marginTop: 6 }}>
            <i style={{ width: `${Math.min(100, (todayCount / goal) * 100)}%` }} />
          </div>
        </div>

        <div className="rule-head" style={{ marginTop: 6 }}>
          <h2>教科と教材</h2>
          <span className="tiny muted">{books.length}冊</span>
        </div>

        <div className="book-list">
          {recentBooks.map((b, i) => {
            const weak = countWeak(
              data,
              b.id,
              b.items.map((it) => String(it.no)),
              data.settings.dir,
            );
            return (
              <button className="book-row" key={b.id} onClick={() => onOpenBook(b.id)}>
                <span className="book-mark">{roman(i + 1)}</span>
                <span className="name">{b.title}</span>
                <span className="sub">
                  {subjectLabel(b.subject)}・{bookCount(b)}項目
                  {weak > 0 && `　苦手 ${weak}`}
                </span>
                <span className="go">開く</span>
              </button>
            );
          })}
          {books.length === 0 && !booting && <div className="empty">教材が読み込めませんでした。通信状況を確認してください。</div>}
        </div>

        <div className="panel">
          <div className="tiny" style={{ letterSpacing: "0.1em", color: "var(--ink-faint)" }}>30分だけ続ける</div>
          <p className="small" style={{ margin: "6px 0 10px", color: "var(--ink-soft)" }}>
            25分学習＋5分休憩。時間まで出題が続きます（P2・これから）。
            いまは10問ずつ続けてください。
          </p>
          <button className="btn ghost block prep" disabled title="P2で追加します">
            タイマー学習（準備中）
          </button>
        </div>
      </div>
    </div>
  );
}

function greeting() {
  const h = new Date().getHours();
  if (h < 11) return "おはよう";
  if (h < 17) return "こんにちは";
  return "こんばんは";
}

function roman(n: number) {
  const r = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
  return r[n - 1] ?? String(n);
}
