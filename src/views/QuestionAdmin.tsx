import { useEffect, useMemo, useState } from "react";
import { api, ApiError, type DiffSummary } from "../lib/api";
import { Book, BookItem } from "../lib/types";
import { parseGen } from "../engine/math";
import { CHOICE_COUNT_OPTIONS, bookChoiceCount } from "../lib/choiceCount";

interface ItemForm {
  no: string;
  prompt: string;
  answer: string;
  groupNo: string;
  pos: string;
  reading: string;
  example: string;
  sentence: string;
  gen: string;
  distractors: string;
  choices: string;
  explanation: string;
}

function emptyItemForm(no = ""): ItemForm {
  return { no, prompt: "", answer: "", groupNo: "", pos: "", reading: "", example: "", sentence: "", gen: "", distractors: "", choices: "", explanation: "" };
}

function toItemForm(item: BookItem): ItemForm {
  return {
    no: String(item.no),
    prompt: item.prompt,
    answer: item.answer,
    groupNo: item.groupNo === undefined ? "" : String(item.groupNo),
    pos: item.pos ?? "",
    reading: item.reading ?? "",
    example: item.example ?? "",
    sentence: item.sentence ?? "",
    gen: item.gen ?? "",
    distractors: item.distractors?.join("\n") ?? "",
    choices: item.choices?.join("\n") ?? "",
    explanation: item.explanation ?? "",
  };
}

function importBody(book: Book, items: BookItem[]): Record<string, unknown> {
  return {
    book: {
      id: book.id,
      subject: book.subject,
      kind: book.kind,
      title: book.title,
      version: book.version,
      items: items.map((item) => ({
        no: item.no,
        ...(item.uid ? { uid: item.uid } : {}),
        ...(item.groupNo === undefined ? {} : { group_no: item.groupNo }),
        prompt: item.prompt,
        answer: item.answer,
        ...(item.pos ? { pos: item.pos } : {}),
        ...(item.reading ? { reading: item.reading } : {}),
        ...(item.example ? { example: item.example } : {}),
        ...(item.sentence ? { sentence: item.sentence } : {}),
        ...(item.gen ? { gen: item.gen } : {}),
        ...(item.distractors?.length ? { distractors: item.distractors } : {}),
        ...(item.choices?.length ? { choices: item.choices } : {}),
        ...(item.explanation ? { explanation: item.explanation } : {}),
      })),
    },
  };
}

export function QuestionAdmin({ books }: { books: Book[] }) {
  const editableBooks = useMemo(
    () => books.filter((book) => book.kind === "drill" || book.kind === "wordbook").sort((a, b) => a.title.localeCompare(b.title, "ja")),
    [books],
  );
  const [bookId, setBookId] = useState("");
  const [book, setBook] = useState<Book | null>(null);
  const [items, setItems] = useState<BookItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [editingNo, setEditingNo] = useState<number | null>(null);
  const [form, setForm] = useState<ItemForm>(() => emptyItemForm());
  const [pending, setPending] = useState<Record<string, unknown> | null>(null);
  const [summary, setSummary] = useState<DiffSummary | null>(null);
  const [committed, setCommitted] = useState(false);
  const [settingBusy, setSettingBusy] = useState(false);
  const itemDraft = editingNo !== null || [
    form.prompt,
    form.answer,
    form.groupNo,
    form.pos,
    form.reading,
    form.example,
    form.sentence,
    form.gen,
    form.distractors,
    form.choices,
    form.explanation,
  ].some((value) => value.trim() !== "");

  useEffect(() => {
    if (!bookId && editableBooks.length > 0) setBookId(editableBooks[0].id);
  }, [bookId, editableBooks]);

  useEffect(() => {
    if (!bookId) {
      setBook(null);
      setItems([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPending(null);
    setSummary(null);
    setBook(null);
    setItems([]);
    api.book(bookId).then((response) => {
      if (cancelled) return;
      setBook(response.book);
      if (response.book.items.some((item) => !Number.isInteger(item.no) || item.no < 1)) {
        setItems([]);
        setError("番号のない問題を含む教材は、個別編集ではなく教材取込から管理してください。");
        return;
      }
      setItems(response.book.items);
      setEditingNo(null);
      setForm(emptyItemForm());
    }).catch((e: unknown) => {
      if (!cancelled) setError(e instanceof ApiError ? e.message : "教材を取得できませんでした。");
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [bookId]);

  function setChangedItems(next: BookItem[]) {
    setItems(next);
    setPending(null);
    setSummary(null);
    setCommitted(false);
    setMessage(null);
  }

  function beginAdd() {
    setEditingNo(null);
    setForm(emptyItemForm(String(Math.max(0, ...items.map((item) => item.no)) + 1)));
    setError(null);
    setMessage(null);
  }

  function beginEdit(item: BookItem) {
    setEditingNo(item.no);
    setForm(toItemForm(item));
    setError(null);
    setMessage(null);
  }

  function saveItem() {
    if (!book) return;
    const no = Number(form.no);
    if (!Number.isInteger(no) || no <= 0 || no > 100_000) {
      setError("番号は1〜100000の整数で入力してください。");
      return;
    }
    if (!form.prompt.trim() || !form.answer.trim()) {
      setError("問題文と答えを入力してください。");
      return;
    }
    if (form.prompt.trim().length > 500 || form.answer.trim().length > 500) {
      setError("問題文と答えは500文字までです。");
      return;
    }
    if (items.some((item) => item.no === no && item.no !== editingNo)) {
      setError("同じ番号の問題がすでにあります。");
      return;
    }
    if (form.groupNo.trim() && !Number.isInteger(Number(form.groupNo))) {
      setError("分類番号は整数で入力してください。");
      return;
    }
    if (book.subject === "math" && !parseGen(form.gen)) {
      setError("数学の問題には、有効な問題生成テンプレートが必要です。");
      return;
    }
    const choices = form.choices.trim()
      ? form.choices.split("\n").map((line) => line.trim()).filter(Boolean)
      : undefined;
    if (choices) {
      if (choices.length < 2 || choices.length > 16) {
        setError("選択肢は2〜16個にしてください。");
        return;
      }
      if (new Set(choices).size !== choices.length) {
        setError("選択肢の中に同じ文が2つ以上あります。");
        return;
      }
      if (!choices.includes(form.answer.trim())) {
        setError("選択肢の中に答えと同じ文を含めてください。");
        return;
      }
    }
    if (form.explanation.trim().length > 500) {
      setError("意味・説明は500文字までです。");
      return;
    }
    const item: BookItem = {
      ...(editingNo === null ? {} : items.find((current) => current.no === editingNo) ?? {}),
      no,
      prompt: form.prompt.trim(),
      answer: form.answer.trim(),
      groupNo: form.groupNo.trim() ? Number(form.groupNo) : undefined,
      pos: form.pos.trim() || undefined,
      reading: form.reading.trim() || undefined,
      example: form.example.trim() || undefined,
      sentence: form.sentence.trim() || undefined,
      gen: form.gen.trim() || undefined,
      distractors: form.distractors.trim()
        ? form.distractors.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 64)
        : undefined,
      choices,
      explanation: form.explanation.trim() || undefined,
    };
    const next = editingNo === null
      ? [...items, item]
      : items.map((current) => current.no === editingNo ? item : current);
    setChangedItems(next.sort((a, b) => a.no - b.no));
    setEditingNo(null);
    setForm(emptyItemForm());
    setError(null);
  }

  function removeItem(item: BookItem) {
    if (!window.confirm(`問題「${item.prompt}」を一覧から外します。差分を確認して確定するまでDBからは削除されません。よろしいですか？`)) return;
    setChangedItems(items.filter((current) => current.no !== item.no));
    if (editingNo === item.no) {
      setEditingNo(null);
      setForm(emptyItemForm());
    }
  }

  async function saveChoiceCount(count: number) {
    if (!book || settingBusy) return;
    setSettingBusy(true);
    setError(null);
    setMessage(null);
    try {
      const saved = await api.updateBookSettings(book.id, { choiceCount: count });
      setBook({ ...book, choiceCount: saved.choiceCount ?? count });
      setMessage(`出題形式を${count}択に保存しました。`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "出題形式を保存できませんでした。");
    } finally {
      setSettingBusy(false);
    }
  }

  async function preview() {
    if (!book) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const body = importBody(book, items);
      const result = await api.importBook({ ...body, mode: "preview" });
      setPending(body);
      setSummary(result.summary);
      setCommitted(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "差分を確認できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!pending || !book || !summary) return;
    if (!window.confirm(
      `問題データを保存します。追加 ${summary.added} 件、変更 ${summary.changed} 件、削除 ${summary.removed} 件です。生徒へ教材更新のお知らせも届きます。よろしいですか？`,
    )) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.importBook({ ...pending, mode: "commit" });
      setSummary(result.summary);
      setPending(null);
      setCommitted(true);
      setMessage("問題データを保存しました。学習記録は番号が同じ項目に引き継がれます。");
      const refreshed = await api.book(book.id);
      setBook(refreshed.book);
      setItems(refreshed.book.items);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "問題データを保存できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" id="question-admin" style={{ marginTop: 18 }}>
      <div className="rule-head">
        <h3>問題データの管理</h3>
        <span className="tiny muted">追加・編集・削除</span>
      </div>
      <p className="small muted" style={{ marginTop: 10 }}>
        教材と問題を選んで編集できます。変更は差分の確認後に保存され、番号が同じ問題の学習記録は引き継がれます。保存すると生徒へ教材更新のお知らせが届きます。新しい教材の作成や一括更新は、下の教材取込を使ってください。
      </p>
      {editableBooks.length === 0 ? (
        <p className="small muted">編集できる教材がありません。</p>
      ) : (
        <>
          <label className="field" style={{ display: "block", marginTop: 12 }}>
            <span className="label">教材</span>
            <select id="question-book" className="input" value={bookId} onChange={(event) => setBookId(event.target.value)}>
              {editableBooks.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>{candidate.title}</option>
              ))}
            </select>
          </label>
          {book && (
            <div className="field" style={{ marginTop: 12 }}>
              <span className="label">出題形式（選択肢の数）</span>
              <div className="seg" role="group" aria-label="出題形式（選択肢の数）">
                {CHOICE_COUNT_OPTIONS.map((n) => (
                  <button
                    key={n}
                    id={`book-choice-count-${n}`}
                    aria-pressed={bookChoiceCount(book) === n}
                    disabled={settingBusy}
                    onClick={() => void saveChoiceCount(n)}
                  >
                    {n}択
                  </button>
                ))}
              </div>
              <p className="tiny muted field-note">
                選択式のときに表示する選択肢の数です。明示的な選択肢が足りない問題は、候補から補います。
              </p>
            </div>
          )}
          {error && <div className="notice" style={{ marginTop: 10 }}>{error}</div>}
          {message && <div className="notice" style={{ marginTop: 10 }}>{message}</div>}
          {loading ? <p className="small muted">教材を読み込み中…</p> : book && !book.items.every((item) => Number.isInteger(item.no) && item.no > 0) ? (
            <p className="small muted">番号のない問題を含む教材は、個別編集ではなく教材取込から管理してください。</p>
          ) : book && (
            <>
              <div className="question-list">
                <div className="question-list-head">
                  <strong>{book.title}</strong>
                  <span className="tiny muted">{items.length}問</span>
                </div>
                {items.map((item) => (
                  <article className="question-row" key={`${item.uid ?? ""}:${item.no}`}>
                    <div className="question-row-text">
                      <span className="tiny muted num">#{item.no}</span>
                      <strong>{item.prompt}</strong>
                      <span className="small">{item.answer}</span>
                    </div>
                    <span className="question-row-actions">
                      <button className="btn-link small" onClick={() => beginEdit(item)}>編集</button>
                      <button className="btn-link small" onClick={() => removeItem(item)}>削除</button>
                    </span>
                  </article>
                ))}
                {items.length === 0 && <p className="small muted">問題がありません。問題を追加してください。</p>}
              </div>

              <div className="question-form">
                <h4>{editingNo === null ? "問題を追加" : `問題 #${editingNo} を編集`}</h4>
                <div className="form-row">
                  <label style={{ width: 120 }}>
                    <span className="label">番号</span>
                    <input id="question-no" className="input" type="number" min={1} max={100000} required value={form.no} onChange={(event) => setForm({ ...form, no: event.target.value })} />
                  </label>
                  <label className="grow">
                    <span className="label">問題文</span>
                    <input id="question-prompt" className="input" required maxLength={500} value={form.prompt} onChange={(event) => setForm({ ...form, prompt: event.target.value })} />
                  </label>
                  <label className="grow">
                    <span className="label">答え</span>
                    <input id="question-answer" className="input" required maxLength={500} value={form.answer} onChange={(event) => setForm({ ...form, answer: event.target.value })} />
                  </label>
                </div>
                <details className="question-extra">
                  <summary>読み・例文などの詳細</summary>
                  <div className="form-row" style={{ marginTop: 10 }}>
                    <label className="grow">
                      <span className="label">読み</span>
                      <input className="input" maxLength={500} value={form.reading} onChange={(event) => setForm({ ...form, reading: event.target.value })} />
                    </label>
                    <label className="grow">
                      <span className="label">品詞</span>
                      <input className="input" maxLength={20} value={form.pos} onChange={(event) => setForm({ ...form, pos: event.target.value })} />
                    </label>
                    <label style={{ width: 120 }}>
                      <span className="label">分類番号</span>
                      <input className="input" type="number" value={form.groupNo} onChange={(event) => setForm({ ...form, groupNo: event.target.value })} />
                    </label>
                  </div>
                  <label className="field" style={{ display: "block", marginTop: 10 }}>
                    <span className="label">例文</span>
                    <textarea className="input" rows={2} maxLength={500} value={form.example} onChange={(event) => setForm({ ...form, example: event.target.value })} />
                  </label>
                  <label className="field" style={{ display: "block", marginTop: 10 }}>
                    <span className="label">英文・文</span>
                    <textarea className="input" rows={2} maxLength={500} value={form.sentence} onChange={(event) => setForm({ ...form, sentence: event.target.value })} />
                  </label>
                  <label className="field" style={{ display: "block", marginTop: 10 }}>
                    <span className="label">意味・説明（解答後に表示・任意）</span>
                    <textarea className="input" rows={2} maxLength={500} value={form.explanation} onChange={(event) => setForm({ ...form, explanation: event.target.value })} />
                  </label>
                  <label className="field" style={{ display: "block", marginTop: 10 }}>
                    <span className="label">選択肢（正解を含む・1行に1つ。空なら自動生成）</span>
                    <textarea className="input" rows={4} value={form.choices} onChange={(event) => setForm({ ...form, choices: event.target.value })} />
                  </label>
                  <label className="field" style={{ display: "block", marginTop: 10 }}>
                    <span className="label">自動選択の誤答候補（明示的な選択肢が無いとき）</span>
                    <textarea className="input" rows={3} value={form.distractors} onChange={(event) => setForm({ ...form, distractors: event.target.value })} />
                  </label>
                  {book.subject === "math" && (
                    <label className="field" style={{ display: "block", marginTop: 10 }}>
                      <span className="label">数学の問題生成テンプレート（JSON）</span>
                      <textarea className="input mono" rows={5} required value={form.gen} onChange={(event) => setForm({ ...form, gen: event.target.value })} />
                    </label>
                  )}
                </details>
                <div className="exam-form-actions">
                  <button className="btn ghost" type="button" onClick={saveItem}>一覧に反映</button>
                  {editingNo !== null && <button className="btn-link small" onClick={() => { setEditingNo(null); setForm(emptyItemForm()); }}>編集をやめる</button>}
                  <button className="btn-link small" onClick={beginAdd}>新しい問題</button>
                </div>
              </div>

              <div className="exam-form-actions">
                <button
                  id="question-preview"
                  className="btn ghost"
                  onClick={() => void preview()}
                  disabled={busy || loading || items.length === 0 || itemDraft}
                >
                  差分を確認
                </button>
                <button id="question-commit" className="btn" onClick={() => void commit()} disabled={busy || !pending}>{busy ? "処理中…" : "この内容で保存"}</button>
              </div>
              {summary && (
                <div className="notice" style={{ marginTop: 12 }}>
                  <strong>{committed ? "保存しました。" : "差分を確認してください（まだ保存していません）。"}</strong>
                  <div className="small" style={{ marginTop: 6 }}>
                    追加 {summary.added} 件 ／ 変更 {summary.changed} 件 ／ 削除 {summary.removed} 件 ／ 変化なし {summary.unchanged} 件
                    {summary.answerChanged > 0 && <> ／ 答えだけ変更 {summary.answerChanged} 件（学習状態は引き継ぎます）</>}
                  </div>
                  {summary.samples.added.length > 0 && <div className="small muted">追加: {summary.samples.added.join("、")}</div>}
                  {summary.samples.changed.length > 0 && <div className="small muted">変更: {summary.samples.changed.join("、")}</div>}
                  {summary.samples.removed.length > 0 && <div className="small muted">削除: {summary.samples.removed.join("、")}</div>}
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
