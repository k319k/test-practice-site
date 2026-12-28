import { IconArrowLeft, IconArrowRight } from "../components/Icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { ExamEvent, UserInfo } from "../lib/types";

interface ExamForm {
  date: string;
  title: string;
  details: string;
}

const localDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

function localDate(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function daysBetween(from: string, to: string): number {
  return Math.round((localDate(to).getTime() - localDate(from).getTime()) / 86_400_000);
}

function emptyForm(date = localDateKey(new Date())): ExamForm {
  return { date, title: "", details: "" };
}

function examError(error: unknown): string {
  return error instanceof ApiError ? error.message : "試験日程を保存できませんでした。";
}

export function ExamCalendar({
  user,
  online,
  onLogin,
}: {
  user: UserInfo | null;
  online: boolean;
  onLogin: () => void;
}) {
  const [events, setEvents] = useState<ExamEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(() => localDateKey(new Date()));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ExamForm>(() => emptyForm());
  const canUse = !!user && user.role !== "guest";

  const reload = useCallback(async (): Promise<boolean> => {
    if (!canUse) return false;
    if (!online) {
      setError("試験日程の表示・変更にはオンライン接続が必要です。");
      return false;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await api.exams();
      setEvents(response.exams);
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "試験日程を取得できませんでした。");
      return false;
    } finally {
      setLoading(false);
    }
  }, [canUse, online]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const today = localDateKey(new Date());
  const upcoming = useMemo(
    () => events.filter((event) => event.date >= today).sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, "ja")),
    [events, today],
  );
  const nextExam = upcoming[0];
  const selectedEvents = events
    .filter((event) => event.date === selectedDate)
    .sort((a, b) => (a.visibility === b.visibility ? a.title.localeCompare(b.title, "ja") : a.visibility === "shared" ? -1 : 1));
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: Array<string | null> = [
    ...Array.from({ length: month.getDay() }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => localDateKey(new Date(month.getFullYear(), month.getMonth(), index + 1))),
  ];
  const eventsByDate = new Map<string, number>();
  for (const event of events) eventsByDate.set(event.date, (eventsByDate.get(event.date) ?? 0) + 1);

  // ホームでは週単位の表示を既定にする。月表示と追加フォームは details に畳む。
  const selected = localDate(selectedDate);
  const weekStart = new Date(selected);
  weekStart.setDate(selected.getDate() - selected.getDay());
  const weekDays = Array.from({ length: 7 }, (_, index) => {
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + index);
    const key = localDateKey(d);
    return {
      key,
      month: d.getMonth() + 1,
      day: d.getDate(),
      weekday: ["日", "月", "火", "水", "木", "金", "土"][index],
      count: eventsByDate.get(key) ?? 0,
    };
  });
  function goToday() {
    const now = new Date();
    const key = localDateKey(now);
    setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    setSelectedDate(key);
    setForm((current) => (editingId ? current : { ...current, date: key }));
  }

  function shiftWeek(amount: number) {
    const next = new Date(localDate(selectedDate));
    next.setDate(next.getDate() + amount * 7);
    const key = localDateKey(next);
    setSelectedDate(key);
    setMonth(new Date(next.getFullYear(), next.getMonth(), 1));
    setForm((current) => (editingId ? current : { ...current, date: key }));
  }

  function shiftMonth(amount: number) {
    const next = new Date(month.getFullYear(), month.getMonth() + amount, 1);
    setMonth(next);
    const selected = localDate(selectedDate);
    if (selected.getFullYear() !== next.getFullYear() || selected.getMonth() !== next.getMonth()) {
      const firstDay = localDateKey(next);
      setSelectedDate(firstDay);
      setForm((current) => (editingId ? current : { ...current, date: firstDay }));
    }
  }

  function beginEdit(event: ExamEvent) {
    setEditingId(event.id);
    setSelectedDate(event.date);
    setMonth(new Date(localDate(event.date).getFullYear(), localDate(event.date).getMonth(), 1));
    setForm({ date: event.date, title: event.title, details: event.details });
    setMessage(null);
    setError(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setForm(emptyForm(selectedDate));
    setMessage(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canUse || !online) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const payload = { date: form.date, title: form.title.trim(), details: form.details.trim() };
      if (editingId) await api.updateExam(editingId, payload);
      else await api.createExam({ ...payload, visibility: "private" });
      setSelectedDate(payload.date);
      setMonth(new Date(localDate(payload.date).getFullYear(), localDate(payload.date).getMonth(), 1));
      setEditingId(null);
      setForm(emptyForm(payload.date));
      const loaded = await reload();
      setMessage(
        loaded
          ? editingId ? "自分用日程を更新しました。" : "自分用日程を登録しました。他の人には表示されません。"
          : "日程は保存されましたが、一覧を再取得できませんでした。オンライン接続を確認してください。",
      );
    } catch (e) {
      setError(examError(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(event: ExamEvent) {
    if (!window.confirm(`自分用日程「${event.title}」を削除しますか？`)) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api.deleteExam(event.id);
      if (editingId === event.id) cancelEdit();
      const loaded = await reload();
      setMessage(loaded ? "自分用日程を削除しました。" : "削除は完了しましたが、一覧を再取得できませんでした。");
    } catch (e) {
      setError(examError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel exam-calendar" id="exam-calendar" aria-labelledby="exam-calendar-title">
      <div className="rule-head">
        <h2 id="exam-calendar-title">試験カレンダー</h2>
        <span className="tiny muted">学校共通・自分用</span>
      </div>
      {!canUse ? (
        <div className="exam-login">
          <p className="small">ログインすると、共有試験日程と自分用の日程を確認できます。</p>
          <button className="btn ghost small" onClick={onLogin}>ログイン</button>
        </div>
      ) : (
        <>
          {nextExam ? (
            <p className="exam-next-line" aria-live="polite">
              次の日程 <b className="num">{daysBetween(today, nextExam.date) === 0 ? "今日" : `あと${daysBetween(today, nextExam.date)}日`}</b>
              <span>　{nextExam.title}（{nextExam.date.slice(5).replace("-", "/")}）</span>
            </p>
          ) : (
            <p className="exam-next-line muted">{loading ? "日程を読み込み中…" : "これからの試験日程はありません。"}</p>
          )}

          <div className="exam-week-head">
            <span className="exam-week-range">
              {weekDays[0].month}/{weekDays[0].day}〜{weekDays[6].month}/{weekDays[6].day}
            </span>
            <span className="exam-week-nav">
              <button type="button" aria-label="前の週" onClick={() => shiftWeek(-1)}><IconArrowLeft size={16} /></button>
              <button type="button" onClick={goToday}>今週</button>
              <button type="button" aria-label="次の週" onClick={() => shiftWeek(1)}><IconArrowRight size={16} /></button>
            </span>
          </div>
          <div className="exam-week-vlist" role="group" aria-label="試験日カレンダー（週表示）">
            {weekDays.map((d) => {
              const dayEvents = events
                .filter((event) => event.date === d.key)
                .sort((a, b) =>
                  a.visibility === b.visibility ? a.title.localeCompare(b.title, "ja") : a.visibility === "shared" ? -1 : 1,
                );
              return (
                <div className={`exam-vrow${d.key === today ? " today" : ""}${d.key === selectedDate ? " selected" : ""}`} key={d.key}>
                  <button
                    type="button"
                    className={`exam-vdate${d.count > 0 ? " has-events" : ""}`}
                    aria-label={`${d.key}${d.count > 0 ? `、日程${d.count}件` : ""}`}
                    aria-pressed={d.key === selectedDate}
                    onClick={() => {
                      setSelectedDate(d.key);
                      if (!editingId) setForm((current) => ({ ...current, date: d.key }));
                    }}
                  >
                    <span className="wd">{d.weekday}</span>
                    <span className="dn num">{d.month}/{d.day}</span>
                  </button>
                  <span className="exam-vevents">
                    {dayEvents.length === 0 ? (
                      <span className="exam-vnone" aria-hidden>—</span>
                    ) : (
                      dayEvents.map((event) => (
                        <span className="exam-vevent" key={event.id}>
                          {event.visibility === "shared" && <span className="b">共通</span>}
                          <span className="t">{event.title}</span>
                        </span>
                      ))
                    )}
                  </span>
                </div>
              );
            })}
          </div>

          <details className="exam-details">
            <summary>月表示・日程を追加</summary>
            <div className="exam-calendar-toolbar">
              <button className="btn ghost small" aria-label="前の月" onClick={() => shiftMonth(-1)}><IconArrowLeft size={16} /></button>
              <strong>{month.getFullYear()}年{month.getMonth() + 1}月</strong>
              <button className="btn ghost small" aria-label="次の月" onClick={() => shiftMonth(1)}><IconArrowRight size={16} /></button>
            </div>
            <div className="exam-calendar-grid" role="grid" aria-label="試験日カレンダー（月表示）">
              {["日", "月", "火", "水", "木", "金", "土"].map((weekday) => (
                <span className="exam-calendar-weekday" role="columnheader" key={weekday}>{weekday}</span>
              ))}
              {cells.map((key, index) => key ? (
                <button
                  type="button"
                  role="gridcell"
                  key={key}
                  className={`exam-calendar-day${key === today ? " today" : ""}${eventsByDate.has(key) ? " has-events" : ""}`}
                  aria-label={`${key}${eventsByDate.has(key) ? `、日程${eventsByDate.get(key)}件` : ""}`}
                  aria-pressed={key === selectedDate}
                  onClick={() => {
                    setSelectedDate(key);
                    if (!editingId) setForm((current) => ({ ...current, date: key }));
                  }}
                >
                  <span>{Number(key.slice(-2))}</span>
                  {eventsByDate.has(key) && <span className="exam-calendar-mark">{eventsByDate.get(key)}件</span>}
                </button>
              ) : (
                <span className="exam-calendar-empty" key={`empty-${index}`} aria-hidden="true" />
              ))}
            </div>

            <div className="exam-selected-day">
              <h3>{selectedDate} の日程</h3>
              {selectedEvents.length === 0 && <p className="small muted">{loading ? "日程を読み込み中…" : "この日の試験日程はありません。"}</p>}
              {selectedEvents.map((event) => (
                <article className="exam-event-row" key={event.id}>
                  <div>
                    <span className={`badge ${event.visibility === "shared" ? "local" : ""}`}>
                      {event.visibility === "shared" ? "学校共通" : "自分だけ"}
                    </span>
                    <strong>{event.title}</strong>
                    {event.details && <p className="small muted">{event.details}</p>}
                  </div>
                  {event.visibility === "private" && (
                    <span className="exam-event-actions">
                      <button className="btn-link small" onClick={() => beginEdit(event)}>編集</button>
                      <button className="btn-link small" onClick={() => void remove(event)} disabled={busy}>削除</button>
                    </span>
                  )}
                </article>
              ))}
            </div>

            <form className="exam-personal-form" onSubmit={(event) => void save(event)}>
              <h3>{editingId ? "自分用日程を編集" : "自分用日程を追加"}</h3>
              <p className="tiny muted">自分用の日程は本人だけに表示され、教員・管理者を含む他の人には公開されません。</p>
              <div className="form-row">
                <label className="grow">
                  <span className="label">日付</span>
                  <input id="exam-personal-date" className="input" type="date" required value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
                </label>
                <label className="grow">
                  <span className="label">試験名</span>
                  <input id="exam-personal-title" className="input" required maxLength={80} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="例：英語の定期試験" />
                </label>
              </div>
              <label className="field" style={{ display: "block", marginTop: 10 }}>
                <span className="label">メモ（任意）</span>
                <input id="exam-personal-details" className="input" maxLength={500} value={form.details} onChange={(event) => setForm({ ...form, details: event.target.value })} placeholder="例：教科書 p.20〜35" />
              </label>
              {error && <div className="notice" style={{ marginTop: 10 }}>{error}</div>}
              {message && <div className="notice" style={{ marginTop: 10 }}>{message}</div>}
              {!online && <p className="tiny muted">オンライン接続後に日程を表示・変更できます。</p>}
              <div className="exam-form-actions">
                <button id="exam-personal-save" className="btn" type="submit" disabled={busy || !online}>{busy ? "保存中…" : editingId ? "更新する" : "自分用に登録"}</button>
                {editingId && <button className="btn ghost" type="button" onClick={cancelEdit}>編集をやめる</button>}
                {loading && <span className="tiny muted">読み込み中…</span>}
              </div>
            </form>
          </details>
        </>
      )}
    </section>
  );
}

export function SharedExamAdmin() {
  const [events, setEvents] = useState<ExamEvent[]>([]);
  const [form, setForm] = useState<ExamForm>(() => emptyForm());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<boolean> => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.exams();
      setEvents(response.exams.filter((event) => event.visibility === "shared"));
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "共有試験日程を取得できませんでした。");
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  function reset() {
    setEditingId(null);
    setForm(emptyForm());
    setMessage(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const payload = { date: form.date, title: form.title.trim(), details: form.details.trim() };
      if (editingId) await api.updateExam(editingId, payload);
      else await api.createExam({ ...payload, visibility: "shared" });
      reset();
      const loaded = await reload();
      setMessage(
        loaded
          ? editingId ? "共有日程を更新しました。" : "共有日程を登録しました。全員のカレンダーに表示されます。"
          : "日程は保存されましたが、一覧を再取得できませんでした。",
      );
    } catch (e) {
      setError(examError(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(event: ExamEvent) {
    if (!window.confirm(`共有日程「${event.title}」を削除します。全員のカレンダーから消えます。よろしいですか？`)) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api.deleteExam(event.id);
      if (editingId === event.id) reset();
      const loaded = await reload();
      setMessage(loaded ? "共有日程を削除しました。" : "削除は完了しましたが、一覧を再取得できませんでした。");
    } catch (e) {
      setError(examError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" id="exam-admin" style={{ marginTop: 18 }}>
      <div className="rule-head">
        <h3>共有試験日程</h3>
        <span className="tiny muted">生徒全員に公開</span>
      </div>
      <p className="small muted" style={{ marginTop: 10 }}>学校共通の日程を登録します。生徒の自分用日程は本人だけが管理・閲覧できます。</p>
      <form onSubmit={(event) => void save(event)}>
        <div className="form-row">
          <label className="grow">
            <span className="label">日付</span>
            <input className="input" type="date" required value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
          </label>
          <label className="grow">
            <span className="label">試験名</span>
            <input className="input" required maxLength={80} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="例：1学期期末試験" />
          </label>
        </div>
        <label className="field" style={{ display: "block", marginTop: 10 }}>
          <span className="label">メモ（任意）</span>
          <input className="input" maxLength={500} value={form.details} onChange={(event) => setForm({ ...form, details: event.target.value })} />
        </label>
        {error && <div className="notice" style={{ marginTop: 10 }}>{error}</div>}
        {message && <div className="notice" style={{ marginTop: 10 }}>{message}</div>}
        <div className="exam-form-actions">
          <button className="btn" type="submit" disabled={busy}>{busy ? "保存中…" : editingId ? "更新する" : "共有日程を登録"}</button>
          {editingId && <button className="btn ghost" type="button" onClick={reset}>編集をやめる</button>}
        </div>
      </form>
      <div className="exam-admin-list">
        {loading && <p className="small muted">共有日程を読み込み中…</p>}
        {!loading && events.length === 0 && !error && <p className="small muted">共有日程はまだありません。</p>}
        {events.map((event) => (
          <article className="exam-event-row" key={event.id}>
            <div>
              <strong>{event.date}　{event.title}</strong>
              {event.details && <p className="small muted">{event.details}</p>}
            </div>
            <span className="exam-event-actions">
              <button className="btn-link small" onClick={() => {
                setEditingId(event.id);
                setForm({ date: event.date, title: event.title, details: event.details });
                setMessage(null);
                setError(null);
              }}>編集</button>
              <button className="btn-link small" onClick={() => void remove(event)} disabled={busy}>削除</button>
            </span>
          </article>
        ))}
      </div>
    </section>
  );
}
