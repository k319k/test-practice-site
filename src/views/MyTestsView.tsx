import { useMemo, useState } from "react";
import { checkMyTest, EMOJI_PALETTE, emojiKey, emojiUsedBy, firstEmoji, MAX_ITEMS, MyTest, parseMyText } from "../lib/myTests";

interface Props {
  /** いまの利用者の自作テスト */
  tests: MyTest[];
  /** この端末の全員分（絵文字の重複を端末内で避けるため） */
  allTests: MyTest[];
  owner: string;
  onChange: (list: MyTest[]) => void;
  onStart: (bookId: string) => void;
  toast: (text: string, err?: boolean) => void;
}

/**
 * 自作テストの作成・編集（設計書 6.5）。
 * 識別用の絵文字を、パレットまたは任意の1絵文字で選ぶ。ほかのテストで使用中の絵文字は選べない。
 */
export function MyTestsView({ tests, allTests, owner, onChange, onStart, toast }: Props) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [title, setTitle] = useState("");
  const [emoji, setEmoji] = useState("");
  const [free, setFree] = useState("");
  const [hand, setHand] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);

  // 重複は自分のテストの中で判定する（別の利用者の自作テストは見えない）
  const parsed = useMemo(() => (text.trim() ? parseMyText(text) : null), [text]);
  const editingId = editing && editing !== "new" ? editing : undefined;
  const usedBy = (e: string) => emojiUsedBy(tests, e, editingId);

  function open(t?: MyTest) {
    setErr(null);
    if (t) {
      setEditing(t.id);
      setTitle(t.title);
      setEmoji(t.emoji);
      setHand(t.hand);
      setText(t.items.map((i) => [i.prompt, i.answer, i.example ?? ""].join("\t")).join("\n"));
    } else {
      setEditing("new");
      setTitle("");
      // 使われていない最初の絵文字を初期値にする
      setEmoji(EMOJI_PALETTE.find((e) => !emojiUsedBy(tests, e)) ?? "");
      setHand(false);
      setText("");
    }
    setFree("");
  }

  function pickFree(v: string) {
    setFree(v);
    const e = firstEmoji(v);
    if (e && !usedBy(e)) setEmoji(e);
  }

  function save() {
    setErr(null);
    const items = parsed?.items ?? [];
    const chk = checkMyTest(tests, { id: editingId, title, emoji, itemCount: items.length });
    if (!chk.ok) {
      setErr(chk.message);
      return;
    }
    const e = firstEmoji(emoji)!;
    if (editingId) {
      onChange(allTests.map((t) => (t.id === editingId ? { ...t, title: title.trim(), emoji: e, hand, items } : t)));
      toast("自作テストを更新しました");
    } else {
      const t: MyTest = { id: `my-${Date.now().toString(36)}`, owner, title: title.trim(), emoji: e, hand, items, createdAt: Date.now() };
      onChange([...allTests, t]);
      toast("自作テストを作りました");
    }
    setEditing(null);
  }

  function remove(t: MyTest) {
    if (!window.confirm(`「${t.title}」を削除します。この端末の記録も消えます。よろしいですか？`)) return;
    onChange(allTests.filter((x) => x.id !== t.id));
  }

  return (
    <div className="page page-narrow">
      <div className="kicker">自作テスト</div>
      <h1>自分で問題を作る</h1>
      <p className="lede">問題と答えを貼り付けて、自分用のテストを作れます。この端末にだけ保存され、ランキングや集計には入りません。</p>

      {editing === null && (
        <>
          <div style={{ marginTop: 18 }}>
            <button className="btn" id="my-new" onClick={() => open()}>新しく作る</button>
          </div>
          <div className="panel" style={{ marginTop: 18 }}>
            {tests.length === 0 && <p className="small muted">まだ自作テストがありません。</p>}
            {tests.map((t) => (
              <div key={t.id} className="mastery-row" style={{ gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: 12 }}>
                <span style={{ fontSize: 28 }} aria-hidden>{t.emoji}</span>
                <span>
                  <b>{t.title}</b>
                  <br />
                  <span className="tiny muted">{t.items.length}問{t.hand ? "・手書き(自己採点)" : ""}</span>
                </span>
                <span style={{ display: "flex", gap: 10 }}>
                  <button className="btn-link small" onClick={() => onStart(t.id)}>出題</button>
                  <button className="btn-link small" onClick={() => open(t)}>編集</button>
                  <button className="btn-link small" onClick={() => remove(t)}>削除</button>
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      {editing !== null && (
        <div className="panel" style={{ marginTop: 18 }}>
          {err && <div className="notice" role="alert">{err}</div>}
          <label style={{ display: "block", marginTop: 8 }}>
            <span className="label">テストの名前（30文字まで）</span>
            <input className="input" id="my-title" value={title} maxLength={30} onChange={(e) => setTitle(e.target.value)} />
          </label>

          <div style={{ marginTop: 14 }}>
            <span className="label">識別用の絵文字　<span style={{ fontSize: 20 }} aria-label={`選択中 ${emoji}`}>{emoji || "—"}</span></span>
            <div className="emoji-grid" role="group" aria-label="絵文字を選ぶ">
              {EMOJI_PALETTE.map((e) => {
                const u = usedBy(e);
                const on = emojiKey(emoji) === emojiKey(e);
                return (
                  <button
                    key={e}
                    type="button"
                    className={`emoji-btn${on ? " on" : ""}`}
                    aria-pressed={on}
                    disabled={!!u}
                    title={u ? `「${u.title}」で使用中` : e}
                    onClick={() => setEmoji(e)}
                  >
                    <span aria-hidden>{e}</span>
                    {u && <span className="emoji-used">使用中</span>}
                  </button>
                );
              })}
            </div>
            <label style={{ display: "block", marginTop: 8 }}>
              <span className="tiny muted">パレットにない絵文字は、ここに1つだけ入力</span>
              <input className="input" id="my-emoji-free" value={free} onChange={(e) => pickFree(e.target.value)} placeholder="例: 🍎" style={{ maxWidth: 160 }} />
            </label>
            {free && !firstEmoji(free) && <p className="tiny" style={{ color: "var(--shu-ink, #a33220)" }}>絵文字を1つだけ入力してください。</p>}
            {free && firstEmoji(free) && usedBy(firstEmoji(free)!) && (
              <p className="tiny" style={{ color: "var(--shu-ink, #a33220)" }}>{firstEmoji(free)} は「{usedBy(firstEmoji(free)!)!.title}」で使用中です。</p>
            )}
          </div>

          <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 14 }}>
            <input type="checkbox" checked={hand} onChange={(e) => setHand(e.target.checked)} />
            <span className="small">手書きで答えて自己採点する（○△×）</span>
          </label>

          <label style={{ display: "block", marginTop: 14 }}>
            <span className="label">問題と答え（CSV または表の貼り付け。列は「問題／答え／単元／固定ID（任意）」）</span>
            <textarea className="input" id="my-text" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={"問題,答え\n日本の首都は？,東京"} />
          </label>
          {parsed && (
            <p className="small" style={{ margin: "6px 0 0" }} role="status">
              読み取れた問題：<b className="num">{parsed.items.length}</b>問（{MAX_ITEMS}問まで）
              {parsed.items.length > 0 && parsed.items.length < 4 && <span className="muted">　※4問未満は入力式で出題します</span>}
              {parsed.errors.length > 0 && (
                <span className="muted">　読めなかった行：{parsed.errors.slice(0, 3).map((e) => (e.line ? `${e.line}行目(${e.msg})` : e.msg)).join("、")}{parsed.errors.length > 3 ? " ほか" : ""}</span>
              )}
            </p>
          )}

          <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
            <button className="btn" id="my-save" onClick={save}>保存する</button>
            <button className="btn ghost" onClick={() => setEditing(null)}>やめる</button>
          </div>
        </div>
      )}
    </div>
  );
}
