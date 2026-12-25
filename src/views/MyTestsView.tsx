import { useMemo, useState } from "react";
import { BookItem, UserInfo } from "../lib/types";
import { formatClass } from "../lib/display";
import { checkMyTest, EMOJI_PALETTE, emojiKey, emojiUsedBy, firstEmoji, MAX_ITEMS, MyScope, MyTest, parseMyText, SCOPE_LABEL } from "../lib/myTests";

export type MySaveResult = { ok: true } | { ok: false; message: string };

export interface MyTestDraft {
  id?: string;
  title: string;
  emoji: string;
  hand: boolean;
  scope: MyScope;
  items: BookItem[];
}

interface Props {
  /** 自分＋共有された自作テスト */
  tests: MyTest[];
  /** ログイン中の利用者（ゲストは null） */
  user: UserInfo | null;
  onSave: (draft: MyTestDraft) => Promise<MySaveResult>;
  onDelete: (test: MyTest) => Promise<MySaveResult>;
  onStart: (bookId: string) => void;
  toast: (text: string, err?: boolean) => void;
}

/**
 * 自作テストの作成・編集・共有（設計書 6.5）。
 * 識別用の絵文字を、パレットまたは任意の1絵文字で選ぶ。ほかのテストで使用中の絵文字は選べない。
 * ログイン中は公開範囲（自分・クラス・学年）を選べ、作成者はニックネームで表示される。
 */
export function MyTestsView({ tests, user, onSave, onDelete, onStart, toast }: Props) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [title, setTitle] = useState("");
  const [emoji, setEmoji] = useState("");
  const [free, setFree] = useState("");
  const [hand, setHand] = useState(false);
  const [scope, setScope] = useState<MyScope>("self");
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ownTests = useMemo(() => tests.filter((t) => t.mine !== false), [tests]);
  const sharedTests = useMemo(() => tests.filter((t) => t.mine === false), [tests]);
  // 重複は自分のテストの中で判定する（別の利用者のテストは編集できない）
  const parsed = useMemo(() => (text.trim() ? parseMyText(text) : null), [text]);
  const editingId = editing && editing !== "new" ? editing : undefined;
  const usedBy = (e: string) => emojiUsedBy(ownTests, e, editingId);

  function open(t?: MyTest) {
    setErr(null);
    if (t) {
      setEditing(t.id);
      setTitle(t.title);
      setEmoji(t.emoji);
      setHand(t.hand);
      setScope(t.scope ?? "self");
      setText(t.items.map((i) => [i.prompt, i.answer, i.example ?? ""].join("\t")).join("\n"));
    } else {
      setEditing("new");
      setTitle("");
      // 使われていない最初の絵文字を初期値にする
      setEmoji(EMOJI_PALETTE.find((e) => !emojiUsedBy(ownTests, e)) ?? "");
      setHand(false);
      setScope("self");
      setText("");
    }
    setFree("");
  }

  function pickFree(v: string) {
    setFree(v);
    const e = firstEmoji(v);
    if (e && !usedBy(e)) setEmoji(e);
  }

  async function save() {
    setErr(null);
    const items = parsed?.items ?? [];
    const chk = checkMyTest(ownTests, { id: editingId, title, emoji, itemCount: items.length });
    if (!chk.ok) {
      setErr(chk.message);
      return;
    }
    const e = firstEmoji(emoji)!;
    const useScope: MyScope = user ? scope : "self";
    setBusy(true);
    try {
      const res = await onSave({ id: editingId, title: title.trim(), emoji: e, hand, scope: useScope, items });
      if (!res.ok) {
        setErr(res.message);
        return;
      }
      toast(editingId ? "自作テストを更新しました" : "自作テストを作りました");
      setEditing(null);
    } finally {
      setBusy(false);
    }
  }

  async function remove(t: MyTest) {
    const where = t.mine === false ? "" : user ? "サーバからも消えます。" : "この端末の記録も消えます。";
    if (!window.confirm(`「${t.title}」を削除します。${where}よろしいですか？`)) return;
    const res = await onDelete(t);
    if (!res.ok) {
      toast(res.message, true);
      return;
    }
    toast("自作テストを削除しました");
  }

  const scopeLabelOf = (t: MyTest) => {
    if (!user || !t.server) return "端末内のみ";
    return SCOPE_LABEL[t.scope] ?? SCOPE_LABEL.self;
  };

  return (
    <div className="page page-narrow">
      <div className="kicker">自作テスト</div>
      <h1>自分で問題を作る</h1>
      <p className="lede">
        {user
          ? "問題と答えを貼り付けて、自分用のテストを作れます。公開範囲を「自分のみ・クラス・学年」から選べ、共有したテストの作成者はニックネームで表示されます。解答は端末内だけに記録され、ランキングや集計には入りません。"
          : "問題と答えを貼り付けて、自分用のテストを作れます。ゲストの自作テストはこの端末にだけ保存され、ランキングや集計には入りません。ログインすると、クラスや学年に共有できます。"}
      </p>

      {editing === null && (
        <>
          <div style={{ marginTop: 18 }}>
            <button className="btn" id="my-new" onClick={() => open()}>新しく作る</button>
          </div>
          <div className="panel" style={{ marginTop: 18 }}>
            {ownTests.length === 0 && <p className="small muted">まだ自作テストがありません。</p>}
            {ownTests.map((t) => (
              <div key={t.id} className="mastery-row" style={{ gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: 12 }}>
                <span style={{ fontSize: 28 }} aria-hidden>{t.emoji}</span>
                <span>
                  <b>{t.title}</b>
                  <br />
                  <span className="tiny muted">
                    {t.items.length}問{t.hand ? "・手書き(自己採点)" : ""}・{scopeLabelOf(t)}
                    {t.server && `・作成: ${t.author ?? "名無し"}`}
                  </span>
                </span>
                <span style={{ display: "flex", gap: 10 }}>
                  <button className="btn-link small" onClick={() => onStart(t.id)}>出題</button>
                  <button className="btn-link small" onClick={() => open(t)}>編集</button>
                  <button className="btn-link small" onClick={() => remove(t)}>削除</button>
                </span>
              </div>
            ))}
          </div>

          {user && sharedTests.length > 0 && (
            <>
              <h2 style={{ marginTop: 26 }}>クラス・学年で共有されたテスト</h2>
              <p className="small muted">ほかの人が共有したテストです。出題すると解答はこの端末にだけ記録されます。</p>
              <div className="panel" style={{ marginTop: 12 }}>
                {sharedTests.map((t) => (
                  <div key={t.id} className="mastery-row" style={{ gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: 12 }}>
                    <span style={{ fontSize: 28 }} aria-hidden>{t.emoji}</span>
                    <span>
                      <b>{t.title}</b>
                      <br />
                      <span className="tiny muted">
                        {t.items.length}問{t.hand ? "・手書き(自己採点)" : ""}・{t.scope === "grade" ? "学年共有" : "クラス共有"}・作成: {t.author ?? "名無し"}
                      </span>
                    </span>
                    <span style={{ display: "flex", gap: 10 }}>
                      <button className="btn-link small" onClick={() => onStart(t.id)}>出題</button>
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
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

          {user && (
            <fieldset style={{ marginTop: 14, border: 0, padding: 0 }}>
              <legend className="label">公開範囲</legend>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 6 }}>
                {(
                  [
                    { value: "self" as const, label: "自分のみ", disabled: false },
                    { value: "class" as const, label: user.klass ? `クラスに公開（${formatClass(user.grade, user.klass)}）` : "クラスに公開（クラス未登録）", disabled: !user.klass },
                    { value: "grade" as const, label: user.grade ? `学年に公開（${user.grade}）` : "学年に公開（学年未登録）", disabled: !user.grade },
                  ]
                ).map((opt) => (
                  <label key={opt.value} className="small" style={{ display: "inline-flex", alignItems: "center", gap: 6, opacity: opt.disabled ? 0.55 : 1 }}>
                    <input
                      type="radio"
                      id={`my-scope-${opt.value}`}
                      name="my-scope"
                      value={opt.value}
                      checked={scope === opt.value}
                      disabled={opt.disabled}
                      onChange={() => setScope(opt.value)}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
              <p className="tiny muted" style={{ marginTop: 6 }}>共有しても作成者はニックネームだけが表示されます。ゲストには公開されません。</p>
            </fieldset>
          )}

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
              {parsed.items.length > 0 && parsed.items.length < 6 && <span className="muted">　※6問未満は4択または入力式で出題します</span>}
              {parsed.errors.length > 0 && (
                <span className="muted">　読めなかった行：{parsed.errors.slice(0, 3).map((e) => (e.line ? `${e.line}行目(${e.msg})` : e.msg)).join("、")}{parsed.errors.length > 3 ? " ほか" : ""}</span>
              )}
            </p>
          )}

          <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
            <button className="btn" id="my-save" onClick={() => void save()} disabled={busy}>保存する</button>
            <button className="btn ghost" onClick={() => setEditing(null)} disabled={busy}>やめる</button>
          </div>
        </div>
      )}
    </div>
  );
}
