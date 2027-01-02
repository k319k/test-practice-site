import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  ArrowLeft,
  Bell,
  CalendarDays,
  ChevronRight,
  FileDown,
  History,
  ListChecks,
  TrendingDown,
  Upload,
  Users,
} from "lucide-react";
import { api, ApiError, ClassSummary, DailyActivityResponse } from "../lib/api";
import { Book, Notice } from "../lib/types";
import { parseChoiceCsv } from "../lib/csvBook";
import { SharedExamAdmin } from "./ExamCalendar";
import { QuestionAdmin } from "./QuestionAdmin";

interface DiffSummary {
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  answerChanged: number;
  samples: { added: string[]; changed: string[]; removed: string[] };
}

const SUBJECT_NAME: Record<string, string> = { kanji: "漢字", english: "英単語", math: "数学", other: "その他", my: "自作" };

function formatStudyTime(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const SAMPLE = `{
  "book": {
    "id": "eng-sample-1",
    "subject": "english",
    "kind": "wordbook",
    "title": "英単語 テスト",
    "items": [
      { "no": 1, "prompt": "achieve", "answer": "達成する", "pos": "動詞" },
      { "no": 2, "prompt": "ancient", "answer": "古代の", "pos": "形容詞" }
    ]
  }
}`;

function ResultBlock({ summary, committed }: { summary: DiffSummary; committed: boolean }) {
  return (
    <div className="notice teacher-notice">
      <strong>{committed ? "取り込みました。" : "差分を確認してください（まだ保存していません）。"}</strong>
      <div className="small teacher-summary-line">
        追加 {summary.added} 件 ／ 変更 {summary.changed} 件 ／ 削除 {summary.removed} 件 ／ 変化なし {summary.unchanged} 件
        {summary.answerChanged > 0 && <> ／ 答えだけ変更 {summary.answerChanged} 件（学習状態は引き継ぎます）</>}
      </div>
      {summary.samples.added.length > 0 && <div className="small muted">追加: {summary.samples.added.join("、")}</div>}
      {summary.samples.changed.length > 0 && <div className="small muted">変更: {summary.samples.changed.join("、")}</div>}
      {summary.samples.removed.length > 0 && <div className="small muted">削除: {summary.samples.removed.join("、")}</div>}
    </div>
  );
}

const MOBILE_QUERY = "(max-width: 860px)";

export function TeacherView({ role, books }: { role: string; books: Book[] }) {
  const [rows, setRows] = useState<ClassSummary[]>([]);
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.matchMedia(MOBILE_QUERY).matches);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const onChange = () => {
      setIsMobile(mq.matches);
      if (!mq.matches) setActiveSection(null);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const menu = useMemo(
    () => [
      { id: "class-overview", label: "クラスの状況", desc: "クラスごとの今週の学習状況", icon: Users },
      { id: "daily-activity", label: "日別の学習状況", desc: "日付とクラスを選んで記録を見る", icon: CalendarDays },
      { id: "question-admin", label: "問題データ", desc: "教材の問題を追加・編集・削除", icon: ListChecks },
      { id: "exam-admin", label: "共有試験日程", desc: "全員のカレンダーに出す日程", icon: CalendarDays },
      { id: "weak-items", label: "よく間違える項目", desc: "クラス別に誤答が多い問題", icon: TrendingDown },
      { id: "book-import", label: "教材を取り込む", desc: "JSON・CSVから一括で登録", icon: Upload },
      { id: "audit-log", label: "閲覧の記録", desc: "個人記録の閲覧などの監査ログ", icon: History },
      { id: "notice-admin", label: "お知らせ", desc: "生徒のホームに出す連絡を配信", icon: Bell },
      ...(role === "admin" ? [{ id: "research-export", label: "研究用データ", desc: "同意者の記録を仮名で書き出し", icon: FileDown }] : []),
    ],
    [role],
  );
  const activeItem = menu.find((item) => item.id === activeSection) ?? null;
  function openSection(id: string) {
    setActiveSection(id);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "auto" });
  }
  function showSection(id: string) {
    return !isMobile || activeSection === id;
  }
  const [live, setLive] = useState(false);
  const [subjectTab, setSubjectTab] = useState<string>("kanji");
  const [dailyDate, setDailyDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dailyGrade, setDailyGrade] = useState("");
  const [dailyClass, setDailyClass] = useState("");
  const [dailySchoolNo, setDailySchoolNo] = useState("");
  const [dailyResult, setDailyResult] = useState<DailyActivityResponse | null>(null);
  const [dailyBusy, setDailyBusy] = useState(false);
  const [dailyErr, setDailyErr] = useState<string | null>(null);
  const gradeOptions = useMemo(
    () => [...new Set(rows.flatMap((row) => row.grade ? [row.grade] : []))],
    [rows],
  );
  const classOptions = useMemo(
    () => rows.filter((row) => row.grade === dailyGrade).map((row) => row.klass),
    [rows, dailyGrade],
  );

  // 教材の取込（M1/M2/M4）
  const [text, setText] = useState(SAMPLE);
  const [summary, setSummary] = useState<DiffSummary | null>(null);
  const [committed, setCommitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, unknown> | null>(null);
  const [csvId, setCsvId] = useState("");
  const [csvTitle, setCsvTitle] = useState("");
  const [importSubject, setImportSubject] = useState("");
  const [csvInfo, setCsvInfo] = useState<string | null>(null);

  // 監査ログ（T1）。集計を見るとその記録が監査ログに入るので、
  // 先に集計を取り、そのあとで監査ログを読む（順序を逆にすると自分の操作が一覧に出ない）
  const [audit, setAudit] = useState<Array<{ id: string; action: string; targetId: string | null; actor: string; createdAt: string }>>([]);
  const [auditLimit, setAuditLimit] = useState(20);
  const [auditErr, setAuditErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await api.classAnalytics();
        if (!cancelled) {
          setRows(r.classes);
          setLive(true);
        }
      } catch {
        /* オフラインでも下の監査ログは読む */
      }
      try {
        const r = await api.audit(100);
        if (!cancelled) setAudit(r.entries ?? []);
      } catch (e) {
        if (!cancelled) setAuditErr(e instanceof ApiError && e.status === 403 ? "監査ログは教員だけが見られます。" : "監査ログを取得できませんでした。");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!dailyGrade && gradeOptions.length > 0) setDailyGrade(gradeOptions[0]);
  }, [dailyGrade, gradeOptions]);

  useEffect(() => {
    if (classOptions.length > 0 && !classOptions.includes(dailyClass)) setDailyClass(classOptions[0]);
    else if (classOptions.length === 0 && dailyClass) setDailyClass("");
  }, [classOptions, dailyClass]);

  async function searchDailyActivity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDailyErr(null);
    setDailyResult(null);
    setDailyBusy(true);
    try {
      const result = await api.dailyActivity({
        date: dailyDate,
        grade: dailyGrade,
        klass: dailyClass,
        schoolNo: dailySchoolNo.trim() || undefined,
      });
      setDailyResult(result);
    } catch (e) {
      setDailyErr(e instanceof ApiError ? e.message : "日別の学習状況を取得できませんでした。");
    } finally {
      setDailyBusy(false);
    }
  }

  function loadCsvFile(file: File) {
    setErr(null);
    setSummary(null);
    setPending(null);
    setCommitted(false);
    setCsvInfo(null);
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? "");
      setText(content);
      const base = file.name.replace(/\.[^.]+$/, "");
      if (!csvTitle.trim()) setCsvTitle(base.slice(0, 100));
      if (!csvId.trim()) {
        const slug = base.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
        setCsvId(slug || "csv-book");
      }
    };
    reader.onerror = () => setErr("CSVファイルを読めませんでした。");
    reader.readAsText(file);
  }

  function parse(): Record<string, unknown> | null {
    setErr(null);
    setCsvInfo(null);
    const raw = text.trim();
    if (!raw) {
      setErr("取り込む内容を入力するか、CSVファイルを選んでください。");
      return null;
    }
    if (!raw.startsWith("{")) {
      const parsedCsv = parseChoiceCsv(raw, { id: csvId, title: csvTitle, subject: importSubject.trim() || undefined });
      if (!parsedCsv.ok) {
        setErr(parsedCsv.message);
        return null;
      }
      setCsvInfo(
        `${parsedCsv.rowCount}問・${parsedCsv.sections.length > 0 ? `セクション${parsedCsv.sections.join("・")}（${parsedCsv.sections.length}区切り）` : "区切りなし"}`,
      );
      return { book: parsedCsv.book };
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      // 教科欄を入力していれば、JSON・CSV どちらの取込でもその教科名を使う
      const subj = importSubject.trim();
      if (subj && parsed && typeof parsed === "object" && parsed.book && typeof parsed.book === "object") {
        parsed.book = { ...(parsed.book as Record<string, unknown>), subject: subj };
      }
      return parsed;
    } catch {
      setErr("JSON として読めません。かっことカンマを確認してください。");
      return null;
    }
  }

  async function preview() {
    const body = parse();
    if (!body) return;
    setBusy(true);
    setCommitted(false);
    try {
      const r = await api.importBook({ ...body, mode: "preview" });
      setSummary(r.summary);
      setPending(body);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "確認に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!pending) return;
    if (!window.confirm("この内容で教材を取り込みます。よろしいですか？（利用者へお知らせが1件届きます）")) return;
    setBusy(true);
    try {
      const r = await api.importBook({ ...pending, mode: "commit" });
      setSummary(r.summary);
      setCommitted(true);
      setPending(null);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "取込に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`page teacher-page ${isMobile ? "teacher-mobile" : ""}`}>
      {isMobile && activeItem ? (
        <>
          <div className="teacher-back-bar">
            <button
              type="button"
              className="teacher-back"
              onClick={() => {
                setActiveSection(null);
                window.scrollTo({ top: 0, behavior: "auto" });
              }}
            >
              <ArrowLeft size={18} aria-hidden="true" />
              メニュー
            </button>
          </div>
          <div className="kicker">教員・管理者</div>
          <h1>{activeItem.label}</h1>
          <p className="lede">{activeItem.desc}。個人の記録の閲覧は監査ログに残ります。</p>
        </>
      ) : (
        <>
          <div className="kicker">教員・管理者</div>
          <h1>{isMobile ? "教員メニュー" : "クラスの状況"}</h1>
          <p className="lede">
            {isMobile
              ? "クラスや教材を確認・編集する項目を選んでください。個人の記録の閲覧は監査ログに残ります。"
              : "個人の記録の閲覧は監査ログに残ります。ランキングや評価には使いません。下のメニューから各項目へ移動できます。"}
          </p>
        </>
      )}
      {!isMobile && (
        <nav className="staff-db-nav" aria-label="教員向け管理メニュー">
          {menu.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => document.getElementById(item.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              {item.label}
            </button>
          ))}
        </nav>
      )}
      {isMobile && activeSection === null && (
        <nav className="teacher-menu" aria-label="教員向け管理メニュー">
          {menu.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} type="button" className="teacher-menu-card" onClick={() => openSection(item.id)}>
                <span className="teacher-menu-icon" aria-hidden="true"><Icon size={21} /></span>
                <span className="teacher-menu-title">{item.label}</span>
                <span className="teacher-menu-desc">{item.desc}</span>
                <ChevronRight size={16} className="teacher-menu-chevron" aria-hidden="true" />
              </button>
            );
          })}
        </nav>
      )}

      <div className="teacher-section" hidden={!showSection("class-overview")}>
        {live && rows.length === 0 && (
          <div className="notice teacher-notice">集計できるクラスがまだありません（仮アカウントは数えません）。</div>
        )}
        <section className="panel" id="class-overview">
          <div className="rule-head">
            <h3>クラス別の学習状況</h3>
            <span className="tiny muted">今週</span>
          </div>
          <div className="table-scroll">
            <table className="wrong-table staff-table staff-table-class">
              <thead>
                <tr>
                  <th>クラス</th>
                  <th>人数</th>
                  <th>今週 学習した人</th>
                  <th>今週 使っていない人</th>
                  <th>今週の解答数</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.grade}-${r.klass}`}>
                    <td className="staff-cell-title" data-label="クラス">{r.klass}</td>
                    <td className="num" data-label="人数">{r.students}</td>
                    <td className="num" data-label="今週 学習した人">{r.activeWeek}</td>
                    <td className="num" data-label="今週 使っていない人">{r.inactiveWeek}</td>
                    <td className="num" data-label="今週の解答数">{r.answersWeek}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="teacher-section" hidden={!showSection("daily-activity")}>
        <section className="panel" id="daily-activity">
          <div className="rule-head">
            <h3>日別の学習状況</h3>
            <span className="tiny muted">個人記録の閲覧は監査ログに残ります</span>
          </div>
          <form className="daily-form" onSubmit={(event) => void searchDailyActivity(event)}>
            <label className="small">
              日付（UTC基準）
              <input className="input" type="date" value={dailyDate} onChange={(event) => setDailyDate(event.target.value)} required />
            </label>
            <label className="small">
              学年
              <select className="input" value={dailyGrade} onChange={(event) => setDailyGrade(event.target.value)} required disabled={gradeOptions.length === 0}>
                {gradeOptions.map((grade) => <option key={grade} value={grade}>{grade}年</option>)}
              </select>
            </label>
            <label className="small">
              組
              <select className="input" value={dailyClass} onChange={(event) => setDailyClass(event.target.value)} required disabled={classOptions.length === 0}>
                {classOptions.map((klass) => <option key={klass} value={klass}>{klass}</option>)}
              </select>
            </label>
            <label className="small">
              番号（任意）
              <input className="input" value={dailySchoolNo} onChange={(event) => setDailySchoolNo(event.target.value)} maxLength={40} />
            </label>
            <button className="btn" type="submit" disabled={dailyBusy || !dailyGrade || !dailyClass}>
              {dailyBusy ? "取得中…" : "表示"}
            </button>
          </form>
          <p className="small muted teacher-form-note">
            時間は解答操作にかかった時間の合計で、問題を読んだ時間などは含まれない目安です。
            教材別の詳細は記録開始後の分のみ確認できます。過去の教材別内訳は復元できません。
          </p>
          {dailyErr && <div className="notice teacher-notice">{dailyErr}</div>}
          {dailyResult && (
            <>
              <p className="small teacher-result-summary">
                {dailyResult.date} ／ {dailyResult.grade}年 {dailyResult.klass}
                {dailyResult.schoolNo ? ` ／ 番号 ${dailyResult.schoolNo}` : ""}
                {"　"}対象 {dailyResult.students.length}人・解答 {dailyResult.students.reduce((sum, student) => sum + student.total.answers, 0)}件・
                解答時間 {formatStudyTime(dailyResult.students.reduce((sum, student) => sum + student.total.studySec, 0))}
              </p>
              {dailyResult.students.length === 0 ? (
                <p className="small muted">該当する在籍中の生徒はいません。</p>
              ) : (
                <div className="table-scroll">
                  <table className="wrong-table staff-table staff-table-daily">
                    <thead>
                      <tr>
                        <th>番号</th>
                        <th>教科</th>
                        <th>教材</th>
                        <th>解答数</th>
                        <th>選択</th>
                        <th>入力</th>
                        <th>書込</th>
                        <th>初回正解</th>
                        <th>解答時間</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dailyResult.students.map((student) => student.books.length > 0
                        ? student.books.map((book) => (
                          <tr key={`${student.schoolNo}-${book.bookId}`}>
                            <td data-label="番号">{student.schoolNo || "—"}</td>
                            <td data-label="教科">{SUBJECT_NAME[book.subject] ?? book.subject}</td>
                            <td className="staff-cell-wide" data-label="教材">{book.title}</td>
                            <td className="num" data-label="解答数">{book.cntSelf + book.cntChoice + book.cntTyped}</td>
                            <td className="num" data-label="選択">{book.cntChoice}</td>
                            <td className="num" data-label="入力">{book.cntTyped}</td>
                            <td className="num" data-label="書込">{book.cntSelf}</td>
                            <td className="num" data-label="初回正解">{book.cntRanked}</td>
                            <td className="num" data-label="解答時間">{formatStudyTime(book.studySec)}</td>
                          </tr>
                        ))
                        : (
                          <tr key={student.schoolNo}>
                            <td data-label="番号">{student.schoolNo || "—"}</td>
                            <td colSpan={7} className="small muted staff-cell-note">
                              {student.breakdownAvailable
                                ? "この日は学習記録がありません。"
                                : `教材別の詳細記録なし（解答 ${student.total.answers}件・解答時間 ${formatStudyTime(student.total.studySec)}）`}
                            </td>
                            <td className="num" data-label="解答時間">{student.breakdownAvailable ? "—" : formatStudyTime(student.total.studySec)}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <div className="teacher-section" hidden={!showSection("question-admin")}>
        <QuestionAdmin books={books} />
      </div>

      <div className="teacher-section" hidden={!showSection("exam-admin")}>
        <SharedExamAdmin />
      </div>

      <div className="teacher-section" hidden={!showSection("weak-items")}>
        <section className="panel" id="weak-items">
          <div className="rule-head">
            <h3>よく間違える項目</h3>
            <span className="tiny muted">初回の誤答が多い順・5回以上出題されたもの（個人は含みません）</span>
          </div>
          <div className="seg teacher-weak-seg" role="group" aria-label="教科">
            {["kanji", "english", "math"].map((sub) => (
              <button key={sub} aria-pressed={subjectTab === sub} onClick={() => setSubjectTab(sub)}>{SUBJECT_NAME[sub]}</button>
            ))}
          </div>
          {rows.length === 0 && <p className="small muted">まだデータがありません。</p>}
          {rows.map((r) => {
            const list = r.weakItems.filter((w) => w.subject === subjectTab);
            return (
              <div key={`w-${r.grade}-${r.klass}`} className="weak-class">
                <strong>{r.klass}</strong>
                {list.length === 0 && <p className="small muted">この教科では、まだ集計できる項目がありません。</p>}
                {list.map((w, i) => (
                  <div key={`${w.bookId}-${w.itemId}`} className="weak-row">
                    <span className="weak-rank num">{i + 1}</span>
                    <span className="weak-prompt">{w.prompt}<span className="weak-book">{w.title}</span></span>
                    <span className="weak-stats num">
                      <span>誤答 {Math.round(w.wrongRate * 100)}%</span>
                      <small>{w.asked}回</small>
                    </span>
                  </div>
                ))}
              </div>
            );
          })}
        </section>
      </div>

      <div className="teacher-section" hidden={!showSection("book-import")}>
        <section className="panel" id="book-import">
          <div className="rule-head">
            <h3>教材を取り込む</h3>
            <span className="tiny muted">確認してから保存</span>
          </div>
          <p className="small muted teacher-panel-copy">
            教材を貼り付けてください。JSONのほか、選択肢付きCSV（番号・単語・意味・選択肢1〜N・正解／正解番号・Section）も取り込めます。
            「教科」に新しい名前（例: VQ、公共）を入れると、その教科としてホームにタイルが追加されます。絵文字の入力は要りません。
            まず差分（追加・変更・削除）を出し、確認してから保存します。明示的な選択肢が無い英単語は、取り込み時に選択肢候補を作ります。
            再取込では語番号で照合し、学習の記録は引き継ぎます。
          </p>
          <div className="form-row import-form-row">
            <label className="grow">
              <span className="label">CSVファイル（選択肢付き教材）</span>
              <input
                id="import-csv-file"
                className="input"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) loadCsvFile(file);
                  e.target.value = "";
                }}
              />
            </label>
            <label className="import-csv-id">
              <span className="label">CSVの教材ID</span>
              <input id="import-csv-id" className="input" value={csvId} maxLength={64} placeholder="英数字・-・_" onChange={(e) => { setCsvId(e.target.value); setPending(null); setSummary(null); }} />
            </label>
            <label className="grow">
              <span className="label">CSVの題名</span>
              <input id="import-csv-title" className="input" value={csvTitle} maxLength={100} placeholder="教材の題名" onChange={(e) => { setCsvTitle(e.target.value); setPending(null); setSummary(null); }} />
            </label>
            <label className="import-csv-id">
              <span className="label">教科（新しく追加も可）</span>
              <input
                id="import-subject"
                className="input"
                list="import-subject-list"
                value={importSubject}
                maxLength={20}
                placeholder="例: VQ / 公共"
                onChange={(e) => { setImportSubject(e.target.value); setPending(null); setSummary(null); }}
              />
              <datalist id="import-subject-list">
                {[...new Set(books.filter((b) => b.kind !== "my").map((b) => b.subject))].map((sub) => (
                  <option key={sub} value={sub}>{SUBJECT_NAME[sub] ?? sub}</option>
                ))}
              </datalist>
            </label>
          </div>
          {csvInfo && <p className="tiny muted teacher-csv-info">CSV: {csvInfo}</p>}
          <textarea
            className="input mono import-textarea"
            rows={10}
            spellCheck={false}
            value={text}
            aria-label="取り込むJSONまたはCSV"
            onChange={(e) => {
              setText(e.target.value);
              setSummary(null);
              setPending(null);
              setCsvInfo(null);
            }}
          />
          {err && <div className="notice teacher-notice">{err}</div>}
          <div className="teacher-actions">
            <button id="import-preview" className="btn ghost" onClick={() => void preview()} disabled={busy}>
              {busy && !pending ? "確認中…" : "差分を確認"}
            </button>
            <button id="import-commit" className="btn" onClick={() => void commit()} disabled={busy || !pending}>
              {busy && pending ? "取り込み中…" : "この内容で取り込む"}
            </button>
          </div>
          {summary && <ResultBlock summary={summary} committed={committed} />}
        </section>
      </div>

      <div className="teacher-section" hidden={!showSection("audit-log")}>
        <section className="panel" id="audit-log">
          <div className="rule-head">
            <h3>閲覧の記録（監査ログ）</h3>
            <span className="tiny muted">直近100件まで</span>
          </div>
          <p className="small muted teacher-panel-copy">
            個人の記録の閲覧・書き出し・承認、教材の更新などの操作を記録しています。定期的に確認してください。
          </p>
          {auditErr && <div className="notice teacher-notice">{auditErr}</div>}
          {audit.length === 0 && !auditErr && <p className="small muted teacher-empty">記録はまだありません。</p>}
          {audit.length > 0 && (
            <>
              <div className="table-scroll">
                <table className="wrong-table staff-table staff-table-audit">
                  <thead>
                    <tr>
                      <th className="staff-col-date">日時</th>
                      <th>操作</th>
                      <th>実行者</th>
                      <th>対象</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.slice(0, auditLimit).map((a) => (
                      <tr key={a.id}>
                        <td className="small muted" data-label="日時">{a.createdAt.replace("T", " ").slice(0, 16)}</td>
                        <td data-label="操作">{auditLabel(a.action)}</td>
                        <td data-label="実行者">{a.actor}</td>
                        <td className="small muted" data-label="対象">{a.targetId ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {audit.length > auditLimit && (
                <div className="teacher-actions teacher-more-actions">
                  <button className="btn ghost" type="button" onClick={() => setAuditLimit((n) => n + 20)}>
                    続きを表示（残り {audit.length - auditLimit} 件）
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <div className="teacher-section" hidden={!showSection("notice-admin")}>
        <NoticeAdmin />
      </div>

      {role === "admin" && (
        <div className="teacher-section" hidden={!showSection("research-export")}>
          <ResearchExport />
        </div>
      )}
    </div>
  );
}

/** 監査ログの action を日本語にする */
function auditLabel(action: string): string {
  const map: Record<string, string> = {
    class_analytics: "クラスの集計を見た",
    teacher_daily_activity: "日別の個人学習状況を見た",
    claims_list: "仮アカウントの一覧を見た",
    claim_merge: "仮アカウントを統合した",
    claim_discard: "仮アカウントを破棄した",
    book_import: "教材を取り込んだ",
    exam_create: "共有試験日程を登録した",
    exam_update: "共有試験日程を更新した",
    exam_delete: "共有試験日程を削除した",
    export_research: "研究用データを書き出した",
  };
  return map[action] ?? action;
}

/** お知らせの配信管理（作成・編集・削除・重要度）。生徒のホームに出る */
function NoticeAdmin() {
  const [list, setList] = useState<Notice[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [important, setImportant] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = () =>
    api
      .notices()
      .then((r) => setList(r.notices))
      .catch(() => setErr("お知らせを取得できませんでした。"));
  useEffect(() => {
    void reload();
  }, []);

  function reset() {
    setEditing(null);
    setTitle("");
    setBody("");
    setImportant(false);
  }

  async function save() {
    setErr(null);
    setMsg(null);
    if (body.trim() === "") {
      setErr("本文を入力してください。");
      return;
    }
    setBusy(true);
    try {
      const payload = { title: title.trim() || undefined, body: body.trim(), importance: important ? ("important" as const) : ("normal" as const) };
      if (editing) await api.updateNotice(editing, payload);
      else await api.createNotice(payload);
      setMsg(editing ? "お知らせを更新しました。" : "お知らせを送りました。");
      reset();
      await reload();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "送信に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm("このお知らせを削除します。生徒の画面からも消えます。よろしいですか？")) return;
    try {
      await api.deleteNotice(id);
      if (editing === id) reset();
      await reload();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "削除に失敗しました。");
    }
  }

  return (
    <section className="panel" id="notice-admin">
      <div className="rule-head">
        <h3>お知らせの配信</h3>
        <span className="tiny muted">生徒のホームに出ます</span>
      </div>
      {err && <div className="notice teacher-notice">{err}</div>}
      {msg && <div className="notice teacher-notice">{msg}</div>}
      <div className="teacher-field">
        <label htmlFor="notice-title">
          <span className="label">題名（任意・40文字まで）</span>
          <input id="notice-title" className="input" value={title} maxLength={40} onChange={(e) => setTitle(e.target.value)} />
        </label>
      </div>
      <div className="teacher-field">
        <label htmlFor="notice-body">
          <span className="label">本文（500文字まで）</span>
          <textarea id="notice-body" className="input" rows={3} maxLength={500} value={body} onChange={(e) => setBody(e.target.value)} placeholder="例: 明日の小テストは p.97〜100 から出ます。" />
        </label>
      </div>
      <label className="teacher-important-toggle" htmlFor="notice-important">
        <input
          id="notice-important"
          type="checkbox"
          checked={important}
          onChange={(e) => setImportant(e.target.checked)}
        />
        <span className="small">重要（目立たせて先頭に出す）</span>
      </label>
      <div className="teacher-actions">
        <button className="btn" onClick={() => void save()} disabled={busy}>{editing ? "更新する" : "送信する"}</button>
        {editing && <button className="btn ghost" onClick={reset}>編集をやめる</button>}
      </div>
      <div className="teacher-notice-list">
        {list.length === 0 && <p className="small muted">お知らせはまだありません。</p>}
        {list.map((n) => (
          <article key={n.id} className="mastery-row teacher-notice-row">
            <div className="teacher-notice-text">
              {n.importance === "important" && <span className="badge local">重要</span>}
              {n.title && <strong>{n.title}</strong>}
              <span className="teacher-notice-body">{n.body}</span>
              <span className="tiny muted">{n.author}・{n.createdAt.replace("T", " ").slice(0, 16)}</span>
            </div>
            <div className="teacher-notice-actions">
              <button
                className="btn-link small"
                onClick={() => {
                  setEditing(n.id);
                  setTitle(n.title ?? "");
                  setBody(n.body);
                  setImportant(n.importance === "important");
                  window.requestAnimationFrame(() => {
                    document.getElementById("notice-title")?.scrollIntoView({ behavior: "smooth", block: "center" });
                  });
                }}
              >
                編集
              </button>
              <button className="btn-link small" onClick={() => void remove(n.id)}>削除</button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

/** 研究用データの書き出し（管理者のみ。同意した人だけ・仮名IDのみ。設計書 11.5） */
function ResearchExport() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  function download(name: string, mime: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function run(format: "json" | "csv") {
    setErr(null);
    setInfo(null);
    if (!window.confirm("研究に同意した人の学習記録を、仮名IDにして書き出します。書き出しは監査ログに残ります（1日5回まで）。よろしいですか？")) return;
    setBusy(true);
    try {
      const r = await api.exportResearch(format);
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === "json") download(`research-${stamp}.json`, "application/json", JSON.stringify({ daily: r.daily, items: r.items, research: r.research }, null, 1));
      else {
        download(`research-daily-${stamp}.csv`, "text/csv;charset=utf-8", "\ufeff" + (r.dailyCsv ?? ""));
        download(`research-items-${stamp}.csv`, "text/csv;charset=utf-8", "\ufeff" + (r.itemsCsv ?? ""));
        download(`research-events-${stamp}.csv`, "text/csv;charset=utf-8", "\ufeff" + (r.researchCsv ?? ""));
      }
      setInfo(`${r.participants}人分を書き出しました。氏名・クラス・番号・メールは含まれません。`);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "書き出しに失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" id="research-export">
      <div className="rule-head">
        <h3>研究用データの書き出し</h3>
        <span className="tiny muted">管理者のみ</span>
      </div>
      <p className="small muted teacher-panel-copy">
        研究への協力に同意した人だけを、仮名ID（個人を特定できない番号）に置き換えて書き出します。成績の変化は「関連が見られた」と表現し、因果は断定しません。
      </p>
      {err && <div className="notice teacher-notice">{err}</div>}
      {info && <div className="notice teacher-notice">{info}</div>}
      <div className="teacher-actions">
        <button className="btn ghost" onClick={() => void run("json")} disabled={busy}>JSONで書き出す</button>
        <button className="btn ghost" onClick={() => void run("csv")} disabled={busy}>CSVで書き出す</button>
      </div>
    </section>
  );
}
