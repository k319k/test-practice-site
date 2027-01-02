import { IconArrowLeft, IconArrowRight } from "../components/Icons";
import { useMemo, useState } from "react";
import { AppData, Book, itemKey, Notice, Subject, UserInfo } from "../lib/types";
import { bookCount, bookShortTitle, subjectLabel } from "../lib/books";
import { countWeak, periodCount, streakDays, todayKey } from "../lib/store";
import { IconChevron } from "../components/Icons";
import { ExamCalendar } from "./ExamCalendar";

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
  onNavigate: (r: { name: "progress" | "ranking" | "login" | "mytests" | "books" }) => void;
  onOpenNotices: () => void;
}

/** 参照実装の教科タイル。記号・色・副題は site.zip の SUBJECT_INFO に合わせる */
const BASE_SUBJECTS: Array<{ id: Subject; mark: string; label: string; tone: string }> = [
  { id: "kanji", mark: "字", label: "漢字", tone: "kanji" },
  { id: "english", mark: "A", label: "英単語", tone: "english" },
  { id: "math", mark: "∑", label: "数学", tone: "math" },
];
const OTHER_SUBJECT = { id: "other" as const, mark: "他", label: "その他", tone: "other" };
const MY_SUBJECT = { id: "my" as const, mark: "＋", label: "自作テスト", tone: "my" };
/** 教員が追加した教科の色。組み込みと重ならない順に割り当てる */
const CUSTOM_TONES = ["c1", "c2", "c3", "c4"];
const firstGrapheme = (s: string) => {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) {
    for (const g of new Seg("ja", { granularity: "grapheme" }).segment(s.trim())) return g.segment;
  }
  return [...s.trim()][0] ?? "・";
};

export function HomeView({ books, data, user, notices, online, queueCount, booting, onOpenBook, onResume, onNavigate, onOpenNotices }: Props) {
  const [selectedSubject, setSelectedSubject] = useState<Subject | null>(null);
  const streak = streakDays(data);
  const week = periodCount(data, 7);
  const today = data.daily[todayKey()];
  const todayCount = today ? today.cntChoice + today.cntTyped + today.cntSelf : 0;
  const goal = 10;
  // 削除された自作テストや教材を指す古い「続き」は無効として扱う（押しても何も起きない状態を防ぐ）
  const rawSession = data.activeSession;
  const session = rawSession && books.some((b) => b.id === rawSession.bookId) ? rawSession : null;
  const lastBook = books.find((b) => b.id === (session?.bookId ?? data.lastBookId)) ?? books[0];
  const answered = session ? session.records.filter((r) => !r.retry).length : 0;

  // 教科ごとの教材（タイルから開くのは、その教科で最後に使った1冊）
  const bySubject = useMemo(() => {
    const m: Partial<Record<Subject, Book[]>> = {};
    for (const b of books) (m[b.subject] ??= []).push(b);
    return m;
  }, [books]);

  // 組み込み3教科 → 旧取込の「その他」（あるときだけ）→ 教員が追加した教科（名前順）→ 自作テスト
  const subjectTiles = useMemo(() => {
    const builtin = new Set(["kanji", "english", "math", "other", "my"]);
    const customs = Object.keys(bySubject)
      .filter((id) => !builtin.has(id) && (bySubject[id]?.length ?? 0) > 0)
      .sort((a, b) => a.localeCompare(b, "ja"))
      .map((id, i) => ({ id, mark: firstGrapheme(subjectLabel(id)), label: subjectLabel(id), tone: CUSTOM_TONES[i % CUSTOM_TONES.length] }));
    return [
      ...BASE_SUBJECTS,
      ...((bySubject.other?.length ?? 0) > 0 ? [OTHER_SUBJECT] : []),
      ...customs,
      MY_SUBJECT,
    ];
  }, [bySubject]);

  const selectedBooks = selectedSubject ? bySubject[selectedSubject] ?? [] : [];

  const selectedWeakCount = useMemo(
    () =>
      selectedBooks.filter((b) => countWeak(data, b.id, b.items.map((it) => itemKey(it)), data.settings.dir) > 0).length,
    [selectedBooks, data],
  );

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
      {notices.length > 0 && (
        <div className="home-notice">
          <div className="notice notice-announce" role="region" aria-label="お知らせ">
            <div className="notice-line">
              <span className="notice-text">
                お知らせ{notices.some((notice) => notice.read !== true) && (
                  <span className="notice-more-count">（未読{notices.filter((notice) => notice.read !== true).length}件）</span>
                )}
              </span>
              <button className="btn-link small notice-more" onClick={onOpenNotices}>一覧を開く</button>
            </div>
          </div>
        </div>
      )}

      {!online && (
        <div className="notice" style={{ marginTop: 0 }}>
          オフラインです。解答はこの端末に保存され、つながったときにまとめて送信します。
          {queueCount > 0 && `（未送信 ${queueCount}件）`}
        </div>
      )}

      {/* 体験中かどうかは開始ボタンの下の一文に畳む。バナーを重ねると
          トップの情報量が増えるため、別の帯は置かない */}

      {/* 今日の目標・連続学習・直近4週間を「続きから始める」の上に置く */}
      <div className="home-top">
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

        <ExamCalendar user={user} online={online} onLogin={() => onNavigate({ name: "login" })} />

      </div>

      <section className="resume" aria-label={session ? "続きから" : "はじめる"}>
        <button
          className="btn block big home-start"
          onClick={() => (session ? onResume() : lastBook && onOpenBook(lastBook.id))}
          disabled={booting || (!session && !lastBook)}
        >
          <span className="home-start-text">
            <span className="home-start-title">{session ? "続きから始める" : "続けて学習する"}</span>
            <span className="home-start-sub">
              {booting
                ? "読み込み中…"
                : session && lastBook
                  ? `${bookShortTitle(lastBook)}　${session.endless ? `${answered}問まで進んでいます` : `${answered}/${session.size}問まで進んでいます`}`
                  : lastBook
                    ? `${subjectLabel(lastBook.subject)}　${bookShortTitle(lastBook)}${user ? "" : "　・体験中"}`
                    : "教材を読み込んでください"}
              {!booting && !session && lastBook && !user && <span className="home-start-sample">（サンプル問題）</span>}
            </span>
          </span>
          <span className="home-go" aria-hidden>
            <IconArrowRight size={18} />
          </span>
        </button>
      </section>

      <section className="home-subjects" aria-labelledby="subjects-head">
          <div className="rule-head">
            <h2 id="subjects-head">教科から選ぶ</h2>
            <span className="tiny muted">タップで前回の続きから</span>
          </div>
          <div className="subject-grid">
            {subjectTiles.map((s) => {
              const list = bySubject[s.id] ?? [];
              const target = bookFor(s.id);
              const locked = s.id === "my" ? false : !target;
              const sub =
                s.id === "math"
                  ? target
                      ? "中学〜3C・単元から選ぶ"
                    : "教材がありません"
                  : s.id === "my"
                    ? list.length > 0
                      ? `${list.length}件${list.some((b) => b.emoji) ? `・${list.map((b) => b.emoji ?? "").join("")}` : ""}`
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

      {/* 教材一覧は全幅に置く。右の細い列に積むと、PC では右だけが長く伸びて
          左が途中で終わる（実測で確認）。横に並べれば一覧性も上がる */}
      <section className="book-shelf" aria-labelledby="shelf-head">
        {selectedSubject && (
          <button className="btn-link small shelf-back" onClick={() => setSelectedSubject(null)}>
            <IconArrowLeft size={14} /> 教科を選び直す
          </button>
        )}
        <div className="rule-head">
          <h2 id="shelf-head">{selectedSubject ? `${subjectLabel(selectedSubject)}の教材` : "教材から選ぶ"}</h2>
          <span className="shelf-meta">
            {selectedSubject && selectedWeakCount > 0 && <span className="weak-badge">苦手 {selectedWeakCount}冊</span>}
            <span className="tiny muted">{selectedSubject ? `${selectedBooks.length}冊` : `${books.length}冊`}</span>
            <button className="btn-link small" onClick={() => onNavigate({ name: "books" })}>教材一覧・検索</button>
          </span>
        </div>

        {selectedSubject ? (
          <>
            <div className="book-list shelf">
              {selectedBooks.map((b) => {
                const weak = countWeak(
                  data,
                  b.id,
                  b.items.map((it) => itemKey(it)),
                  data.settings.dir,
                );
                return (
                  <button className="book-row" key={b.id} onClick={() => onOpenBook(b.id)}>
                    <span className="name">{b.title}</span>
                    <span className="sub">{bookCount(b)}項目{weak > 0 && `・苦手 ${weak}`}</span>
                    <IconChevron className="row-go" />
                  </button>
                );
              })}
              {selectedBooks.length === 0 && selectedSubject !== "my" && !booting && (
                <div className="empty">この教科の教材はありません。</div>
              )}
            </div>
            {selectedSubject === "my" && (
              <button className="shelf-more" onClick={() => onNavigate({ name: "mytests" })}>
                自作テストを作成・管理
              </button>
            )}
          </>
        ) : (
          <div className="book-subject-grid">
            {subjectTiles.map((s) => {
              const list = bySubject[s.id] ?? [];
              const itemCount = list.reduce((count, book) => count + bookCount(book), 0);
              const disabled = s.id !== "my" && list.length === 0;
              const meta = list.length > 0
                ? `${list.length}教材・${itemCount}項目`
                : s.id === "my" ? "作成したテスト" : "教材がありません";
              return (
                <button
                  className={`book-subject-card tone-${s.tone}`}
                  key={s.id}
                  disabled={disabled}
                  onClick={() => setSelectedSubject(s.id)}
                >
                  <span className="subject-mark" aria-hidden>{s.mark}</span>
                  <span className="subject-label">{s.label}</span>
                  <span className="subject-sub">{meta}</span>
                  <IconChevron className="row-go" aria-hidden />
                </button>
              );
            })}
            {books.length === 0 && !booting && (
              <div className="empty">教材が読み込めませんでした。通信状況を確認してください。</div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
