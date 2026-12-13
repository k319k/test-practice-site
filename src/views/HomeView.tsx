import { useMemo, useState } from "react";
import { AppData, Book, Notice, Subject, UserInfo } from "../lib/types";
import { bookCount, bookShortTitle, subjectLabel } from "../lib/books";
import { countWeak, periodCount, streakDays, todayKey } from "../lib/store";
import { IconChevron, IconX } from "../components/Icons";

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
  onNavigate: (r: { name: "progress" | "ranking" | "login" | "mytests" }) => void;
  onDismissNotices: () => void;
  /** お知らせを既読にする（ログイン中はサーバにも記録） */
  onMarkRead: (ids: string[]) => void;
}

/** 参照実装の教科タイル。記号・色・副題は site.zip の SUBJECT_INFO に合わせる */
const SUBJECTS: Array<{ id: Subject; mark: string; label: string; tone: string }> = [
  { id: "kanji", mark: "字", label: "漢字", tone: "kanji" },
  { id: "english", mark: "A", label: "英単語", tone: "english" },
  { id: "math", mark: "∑", label: "数学", tone: "math" },
  { id: "my", mark: "＋", label: "自作テスト", tone: "my" },
];

export function HomeView({ books, data, user, notices, online, queueCount, booting, onOpenBook, onResume, onNavigate, onDismissNotices, onMarkRead }: Props) {
  // 教材一覧は最初の4冊だけ出し、残りは「すべて見る」で開く（トップの情報量を減らす）
  const [showAllBooks, setShowAllBooks] = useState(false);
  const [noticesOpen, setNoticesOpen] = useState(false);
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

  // 右の列に置く「苦手が残っている教材」。全部並べると縦に伸びるだけなので上位3件
  const weakBooks = useMemo(() => {
    return books
      .map((b) => ({ book: b, weak: countWeak(data, b.id, b.items.map((it) => String(it.no)), data.settings.dir) }))
      .filter((r) => r.weak > 0)
      .sort((a, b) => b.weak - a.weak)
      .slice(0, 3);
  }, [books, data]);

  const squares = useMemo(() => {
    // 4週間（日曜始まり）×7列。曜日が縦に揃い、何週前かも行で読める。
    // 未来の日は空きマスにして、28日をただ横一列に並べない。
    const out: Array<{ key: string; on: boolean; today: boolean; blank?: boolean }> = [];
    const today = new Date();
    const todayK = todayKey(today.getTime());
    const start = new Date(today);
    start.setDate(start.getDate() - start.getDay() - 21);
    for (let i = 0; i < 28; i++) {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      const key = todayKey(d.getTime());
      if (key > todayK) {
        out.push({ key, on: false, today: false, blank: true });
        continue;
      }
      const log = data.daily[key];
      const n = log ? log.cntChoice + log.cntTyped + log.cntSelf : 0;
      out.push({ key, on: n > 0, today: key === todayK });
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
          PC では案内と開始を全幅の帯にし、下を2列（左=統計と教科、右=28日と苦手）にする */}
      {!online && (
        <div className="notice" style={{ marginTop: 0 }}>
          オフラインです。解答はこの端末に保存され、つながったときにまとめて送信します。
          {queueCount > 0 && `（未送信 ${queueCount}件）`}
        </div>
      )}

      {/* 体験中かどうかは開始ボタンの下の一文に畳む。バナーを重ねると
          トップの情報量が増えるため、別の帯は置かない */}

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
                    ? `${subjectLabel(lastBook.subject)}　${bookShortTitle(lastBook)}${user ? "" : "　・体験中（サンプル問題）"}`
                    : "教材を読み込んでください"}
            </span>
          </span>
          <span className="home-go" aria-hidden>
            →
          </span>
        </button>
      </section>

      {/* お知らせ。学習の起点（上の開始ボタン）より弱く、帯には先頭の1件だけを出す。
          全文と2件目以降は開いて読む（設計書 4.4・DESIGN.md §7） */}
      {dedupedNotices.length > 0 && (() => {
        const top = dedupedNotices[0];
        const unread = dedupedNotices.filter((n) => n.read !== true);
        const important = top.importance === "important";
        return (
          <div className={`notice notice-announce${important ? " important" : ""}`} role="region" aria-label="お知らせ">
            <div className="notice-line">
              {important && <span className="chip important">重要</span>}
              {top.read !== true && <span className="chip unread" aria-label="未読">未読</span>}
              <span className="notice-text">
                <b>{top.title ? `${top.title}　` : `${top.author}　`}</b>
                {noticesOpen ? "" : top.body}
              </span>
              <button
                className="btn-link small notice-more"
                aria-expanded={noticesOpen}
                onClick={() => {
                  const next = !noticesOpen;
                  setNoticesOpen(next);
                  if (next && unread.length > 0) onMarkRead(unread.map((n) => n.id));
                }}
              >
                {noticesOpen ? "閉じる" : `開く${unread.length > 0 ? `（未読${unread.length}）` : dedupedNotices.length > 1 ? `（${dedupedNotices.length}件）` : ""}`}
              </button>
              <button className="notice-close" aria-label="お知らせを閉じる" title="閉じる" onClick={() => { if (unread.length > 0) onMarkRead(unread.map((n) => n.id)); onDismissNotices(); }}>
                <IconX size={18} />
              </button>
            </div>
            {noticesOpen && (
              <ul className="notice-list">
                {dedupedNotices.map((n) => (
                  <li key={n.id} className={n.importance === "important" ? "important" : undefined}>
                    <div className="notice-item-head">
                      {n.importance === "important" && <span className="chip important">重要</span>}
                      <b>{n.title ?? n.author}</b>
                      <span className="tiny muted">{n.author}・{n.createdAt.slice(0, 10)}</span>
                    </div>
                    <p>{n.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })()}

      {/* PC は「統計2枚＋学習の記録」を横に並べ、その下に教科と教材を全幅で置く。
          2カラムのまま教科を左に詰めると、右半分と教科の下に大きな空白ができる */}
      <div className="home-overview home-cols">
        <div className="stat-pair home-stats">
          <div className="stat">
            <div className="k">今日の目標</div>
            <div className="v num">
              {Math.min(todayCount, 99)}
              <span className="u">/ {goal} 問</span>
            </div>
            <div className="meter stat-foot">
              <i style={{ width: `${Math.min(100, (todayCount / goal) * 100)}%` }} />
            </div>
          </div>
          <div className="stat">
            <div className="k">連続学習</div>
            <div className="v num">
              {streak}
              <span className="u">日</span>
            </div>
            <div className="tiny muted stat-foot">週1日の休みはOK</div>
          </div>
        </div>

        {/* スマホは統計 → 28日 → 教科の順（統計のまとまりを分断しない）。
            PC は grid-area で「統計＋28日」の1段目、教科を2段目に置く */}
        <div className="panel home-activity">
          <div className="rule-head" style={{ borderBottom: 0, paddingBottom: 0 }}>
            <h3>直近4週間</h3>
            <span className="tiny muted activity-today">
              今日 <b className="num">{todayCount}</b>問
            </span>
          </div>
          <div className="streak-body">
            <div className="streak-cal">
              <div className="streak-head" aria-hidden>
                <span />
                {["日", "月", "火", "水", "木", "金", "土"].map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
              <div className="streak-grid" aria-hidden>
                {["3週前", "2週前", "先週", "今週"].map((label, wi) => (
                  <div className="streak-row" key={label}>
                    <span className="streak-row-label">{label}</span>
                    {squares.slice(wi * 7, wi * 7 + 7).map((s) =>
                      s.blank ? (
                        <span key={s.key} className="sq-blank" />
                      ) : (
                        <span key={s.key} className={`sq ${s.on ? "on" : ""} ${s.today ? "today" : ""}`} title={s.key} />
                      ),
                    )}
                  </div>
                ))}
              </div>
            </div>
            {/* カレンダーの右に今週の数字と凡例。広いカードの右半分を空けない */}
            <div className="streak-side">
              <div className="streak-side-k">今週</div>
              <div className="streak-side-v num">
                {week.count}
                <span className="u">問</span>
              </div>
              <div className="streak-side-sub tiny muted">{week.days}日学習</div>
              <div className="streak-legend" aria-hidden>
                <span><i className="lg-on" />学習した日</span>
                <span><i className="lg-today" />今日</span>
              </div>
            </div>
          </div>
        </div>

        <section className="home-subjects" aria-labelledby="subjects-head">
          <div className="rule-head">
            <h2 id="subjects-head">教科から選ぶ</h2>
            <span className="tiny muted">タップで前回の続きから</span>
          </div>
          <div className="subject-grid">
            {SUBJECTS.map((s) => {
              const list = bySubject[s.id] ?? [];
              const target = bookFor(s.id);
              const locked = s.id === "my" ? false : !target;
              const sub =
                s.id === "math"
                  ? target
                    ? "中学〜3C・分野で選ぶ"
                    : "教材がありません"
                  : s.id === "my"
                    ? list.length > 0
                      ? `${list.length}件・${list.map((b) => b.emoji ?? "").join("")}`
                      : "自分で問題を作る"
                    : target
                      ? `${list.length > 1 ? `${list.length}冊・` : ""}${bookShortTitle(target)}`
                      : "教材がありません";
              return (
                <button
                  key={s.id}
                  className={`subject-tile tone-${s.tone}`}
                  disabled={locked}
                  onClick={() => (s.id === "my" ? onNavigate({ name: "mytests" }) : target && onOpenBook(target.id))}
                >
                  <span className="subject-mark">{s.mark}</span>
                  <span className="subject-label">{s.label}</span>
                  <span className="subject-sub">{sub}</span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* 苦手があるときだけ出す。無い日に空の見出しを置かない */}
      {weakBooks.length > 0 && (
        <section className="home-weak" aria-labelledby="weak-head">
          <div className="rule-head">
            <h2 id="weak-head">苦手が残っている</h2>
            <span className="tiny muted">{weakBooks.length}冊</span>
          </div>
          <div className="book-list weak">
            {weakBooks.map(({ book, weak }) => (
              <button className="book-row" key={book.id} onClick={() => onOpenBook(book.id)}>
                <span className="book-mark">{bookMark(book.subject)}</span>
                <span className="name">{book.title}</span>
                <span className="sub">苦手 {weak}項目</span>
                <IconChevron className="row-go" />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 教材一覧は全幅に置く。右の細い列に積むと、PC では右だけが長く伸びて
          左が途中で終わる（実測で確認）。横に並べれば一覧性も上がる */}
      <section className="book-shelf" aria-labelledby="shelf-head">
        <div className="rule-head">
          <h2 id="shelf-head">教材から選ぶ</h2>
          <span className="tiny muted">{books.length}冊</span>
        </div>

        <div className="book-list shelf">
          {(showAllBooks ? recentBooks : recentBooks.slice(0, 4)).map((b, i) => {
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
                <IconChevron className="row-go" />
              </button>
            );
          })}
          {books.length === 0 && !booting && <div className="empty">教材が読み込めませんでした。通信状況を確認してください。</div>}
        </div>
        {recentBooks.length > 4 && (
          <button className="shelf-more" onClick={() => setShowAllBooks((v) => !v)} aria-expanded={showAllBooks}>
            {showAllBooks ? "表示を戻す" : `すべての教材を見る（${recentBooks.length}冊）`}
          </button>
        )}
      </section>
    </div>
  );
}

/** 教科の印。教材一覧のローマ数字と混ざらないよう、右の列では教科で示す */
function bookMark(subject: string) {
  if (subject === "kanji") return "字";
  if (subject === "english") return "A";
  if (subject === "math") return "∑";
  return "✎";
}

function roman(n: number) {
  const r = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
  return r[n - 1] ?? String(n);
}
