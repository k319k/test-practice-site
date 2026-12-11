import { useMemo } from "react";
import { AppData, Book, Notice, Subject, UserInfo } from "../lib/types";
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

/** 参照実装の教科タイル。記号・色・副題は site.zip の SUBJECT_INFO に合わせる */
const SUBJECTS: Array<{ id: Subject; mark: string; label: string; tone: string }> = [
  { id: "kanji", mark: "字", label: "漢字", tone: "kanji" },
  { id: "english", mark: "A", label: "英単語", tone: "english" },
  { id: "math", mark: "∑", label: "数学", tone: "math" },
  { id: "my", mark: "✎", label: "自作テスト", tone: "my" },
];

export function HomeView({ books, data, user, notices, online, queueCount, booting, onOpenBook, onResume, onNavigate, onDismissNotices }: Props) {
  const streak = streakDays(data);
  const week = periodCount(data, 7);
  const today = data.daily[todayKey()];
  const todayCount = today ? today.cntChoice + today.cntTyped + today.cntSelf : 0;
  const goal = 10;
  const lastBook = books.find((b) => b.id === (data.activeSession?.bookId ?? data.lastBookId)) ?? books[0];
  const session = data.activeSession;
  const answered = session ? session.records.filter((r) => !r.retry).length : 0;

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

  // 教科ごとの教材（タイルから開くのは、その教科で最後に使った1冊）
  const bySubject = useMemo(() => {
    const m: Partial<Record<Subject, Book[]>> = {};
    for (const b of books) (m[b.subject] ??= []).push(b);
    return m;
  }, [books]);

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

  /** タイルから開く1冊。最後に使った教材がその教科ならそれを優先 */
  function bookFor(s: Subject): Book | undefined {
    const list = bySubject[s] ?? [];
    if (lastBook && lastBook.subject === s && list.some((b) => b.id === lastBook.id)) return lastBook;
    return list[0];
  }

  return (
    <div className="page home-page">
      {/* 参照のホームと同じ並び。案内 → 開始 → 統計2枚 → 教科タイル。
          見出しはヘッダーの「テスト等練習サイト」1つだけ（h1 を重ねない）。
          PC では右に「直近28日」と教材一覧を置く（1列のまま縦に伸ばさない） */}
      <div className="home-cols">
        <div className="home-col home-col-main">
          {!online && (
            <div className="notice" style={{ marginTop: 0 }}>
              オフラインです。解答はこの端末に保存され、つながったときにまとめて送信します。
              {queueCount > 0 && `（未送信 ${queueCount}件）`}
            </div>
          )}

          {!user && (
            <div className="home-lead">
              <b>ログインなしで体験中です。</b>
              サンプル問題だけが使えます。ログインすると全範囲・記録の保存・ランキングが使えます。
              <button className="btn-link" onClick={() => onNavigate({ name: "login" })}>
                ログイン
              </button>
            </div>
          )}

          {/* お知らせは1件だけ（DESIGN.md §7）。2件目以降は「記録」側で読む */}
          {dedupedNotices.slice(0, 1).map((n) => (
            <div className="notice notice-announce" key={n.id}>
              <b>{n.author}</b>　{n.body}
              <button className="btn-link small tap" style={{ marginLeft: 10 }} onClick={onDismissNotices}>
                閉じる
              </button>
            </div>
          ))}

          <section className="resume" aria-label={session ? "続きから" : "はじめる"}>
            <button
              className="btn block big home-start"
              onClick={() => (session ? onResume() : lastBook && onOpenBook(lastBook.id))}
              disabled={booting || (!session && !lastBook)}
            >
              <span className="home-play" aria-hidden>
                ▶
              </span>
              <span className="home-start-text">
                <span className="home-start-title">{session ? "続きから始める" : "続けて学習する"}</span>
                <span className="home-start-sub">
                  {booting
                    ? "読み込み中…"
                    : session && lastBook
                      ? `${bookShortTitle(lastBook)}　${answered}/${session.size}問まで進んでいます`
                      : lastBook
                        ? `${subjectLabel(lastBook.subject)}　${bookShortTitle(lastBook)}`
                        : "教材を読み込んでください"}
                </span>
              </span>
            </button>
          </section>

          <div className="stat-pair">
            <div className="stat">
              <div className="k">今日の目標</div>
              <div className="v num">
                {Math.min(todayCount, 99)}
                <span className="u">/ {goal} 問</span>
              </div>
              <div className="meter" style={{ marginTop: 8 }}>
                <i style={{ width: `${Math.min(100, (todayCount / goal) * 100)}%` }} />
              </div>
            </div>
            <div className="stat">
              <div className="k">連続学習</div>
              <div className="v num">
                {streak}
                <span className="u">日</span>
              </div>
              <div className="tiny muted" style={{ marginTop: 6 }}>週1日の休みはOK</div>
            </div>
          </div>

          <div className="subject-grid">
            {SUBJECTS.map((s) => {
              const list = bySubject[s.id] ?? [];
              const target = bookFor(s.id);
              const locked = !target;
              const sub =
                s.id === "math"
                  ? "これから"
                  : s.id === "my"
                    ? user
                      ? "教材を取り込む"
                      : "ログイン後に使えます"
                    : target
                      ? `${list.length > 1 ? `${list.length}冊・` : ""}${bookShortTitle(target)}`
                      : "教材がありません";
              return (
                <button
                  key={s.id}
                  className={`subject-tile tone-${s.tone}`}
                  disabled={locked}
                  onClick={() => target && onOpenBook(target.id)}
                >
                  <span className="subject-mark">{s.mark}</span>
                  <span className="subject-label">{s.label}</span>
                  <span className="subject-sub">{sub}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="home-col home-col-side">
          <div className="panel">
            <div className="rule-head" style={{ borderBottom: 0, paddingBottom: 0 }}>
              <h3>直近28日</h3>
              <span className="tiny muted">今日 {todayCount}問・今週 {week.days}日</span>
            </div>
            <div className="streak-squares" aria-hidden style={{ marginTop: 10 }}>
              {squares.map((s) => (
                <span key={s.key} className={`sq ${s.on ? "on" : ""} ${s.today ? "today" : ""}`} title={s.key} />
              ))}
            </div>
          </div>

          <div className="rule-head" style={{ marginTop: 18 }}>
            <h2>教材から選ぶ</h2>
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
        </div>
      </div>
    </div>
  );
}

function roman(n: number) {
  const r = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
  return r[n - 1] ?? String(n);
}
