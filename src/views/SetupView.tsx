import { useMemo, useState } from "react";
import { AppData, Book, Direction } from "../lib/types";
import { countWeak } from "../lib/store";
import { dirLabel } from "../lib/quiz";

interface Props {
  book: Book | null;
  data: AppData;
  onStart: (bookId: string, size: number, dir: Direction, typedEnabled: boolean) => void;
  onBack: () => void;
}

const SIZES = [5, 10, 20];

export function SetupView({ book, data, onStart, onBack }: Props) {
  const [size, setSize] = useState(10);
  const [dir, setDir] = useState<Direction>(data.settings.dir);
  const [typed, setTyped] = useState(data.settings.typedEnabled);
  const [mode, setMode] = useState<"all" | "weak" | "new">("all");

  const groups = useMemo(() => {
    if (!book) return [];
    // 漢字の教材はページ単位のまとまりに分ける（20〜40項目）
    const chunk = 25;
    const out: Array<{ label: string; items: typeof book.items }> = [];
    for (let i = 0; i < book.items.length; i += chunk) {
      const items = book.items.slice(i, i + chunk);
      out.push({ label: `${items[0].no}–${items[items.length - 1].no}`, items });
    }
    return out;
  }, [book]);

  const [selected, setSelected] = useState<Set<number> | null>(null);

  if (!book) {
    return (
      <div className="page page-narrow">
        <p>教材が見つかりません。</p>
        <button className="btn" onClick={onBack}>ホームへ戻る</button>
      </div>
    );
  }

  const weakCount = countWeak(data, book.id, book.items.map((i) => String(i.no)), dir);
  const targetCount = selected ? [...selected].reduce((sum, idx) => sum + (groups[idx]?.items.length ?? 0), 0) : book.items.length;

  return (
    <div className="page page-narrow">
      <button className="btn-link small" onClick={onBack}>← ホーム</button>
      <div className="kicker" style={{ marginTop: 14 }}>セット設定</div>
      <h1>{book.title}</h1>
      <p className="lede">
        {book.items.length}項目から、出題エンジンが「未習・苦手・忘れかけ」を優先して選びます。
      </p>

      <div className="field">
        <span className="label">セットの長さ</span>
        <div className="seg" role="group" aria-label="セットの長さ">
          {SIZES.map((s) => (
            <button key={s} aria-pressed={size === s} onClick={() => setSize(s)}>
              {s}問
            </button>
          ))}
        </div>
        <span className="seg-label">標準は10問</span>
      </div>

      <div className="field">
        <span className="label">範囲</span>
        <div className="seg" role="group" aria-label="出題範囲" style={{ marginBottom: 10 }}>
          <button aria-pressed={mode === "all"} onClick={() => { setMode("all"); setSelected(null); }}>全体</button>
          <button aria-pressed={mode === "weak"} onClick={() => { setMode("weak"); setSelected(null); }}>苦手 {weakCount}</button>
        </div>
        <div className="range-grid">
          {groups.map((g, idx) => {
            const active = selected ? selected.has(idx) : mode === "all";
            return (
              <button
                key={g.label}
                className="range-chip"
                aria-pressed={active}
                onClick={() => {
                  setMode("all");
                  const next = new Set(selected ?? groups.map((_, i) => i));
                  if (next.has(idx)) next.delete(idx);
                  else next.add(idx);
                  setSelected(next.size === groups.length ? null : next);
                }}
              >
                <span>{g.label}</span>
                <span className="c num">{g.items.length}</span>
              </button>
            );
          })}
        </div>
        <p className="tiny muted" style={{ marginTop: 8 }}>
          いまの対象: {mode === "weak" ? `苦手 ${weakCount}項目` : `${targetCount}項目`}
        </p>
      </div>

      <div className="field">
        <span className="label">出題の向き</span>
        <div className="seg" role="group" aria-label="出題の向き">
          <button aria-pressed={dir === "fwd"} onClick={() => setDir("fwd")}>{dirLabel(book.subject, "fwd")}</button>
          <button aria-pressed={dir === "rev"} onClick={() => setDir("rev")}>{dirLabel(book.subject, "rev")}</button>
        </div>
      </div>

      <div className="field">
        <span className="label">解答のしかた</span>
        <div className="seg" role="group" aria-label="解答のしかた">
          <button aria-pressed={!typed} onClick={() => setTyped(false)}>選択式</button>
          <button aria-pressed={typed} onClick={() => setTyped(true)}>選択＋入力</button>
        </div>
        <p className="tiny muted" style={{ marginTop: 8 }}>
          習熟すると入力式に進みます（設計書 5.5）。苦手に戻ると選択式に戻ります。
        </p>
      </div>

      {/* 狭い画面では「はじめる」を画面下に固定する（DESIGN.md §9-3） */}
      <div className="setup-foot">
        <button
          className="btn block big"
          style={{ marginTop: 0 }}
          onClick={() => onStart(book.id, size, dir, typed)}
        >
          {size}問をはじめる
        </button>
        <p className="tiny muted" style={{ textAlign: "center", marginTop: 8 }}>
          起動から2操作以内。途中でやめても、解いた分は記録されます。
        </p>
      </div>
    </div>
  );
}
