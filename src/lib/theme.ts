// 画面テーマ（ライト／ダーク）。端末に保存し、既定は参照実装どおりダーク。
// applyTheme を最初の描画前に呼ぶので、切り替え時のちらつきは出ない。
export type Theme = "dark" | "light";

const KEY = "tps:theme";

export function loadTheme(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark") return v;
  } catch {
    /* 保存不可（プライベートモード等）でも既定で動かす */
  }
  return "dark";
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

export function saveTheme(theme: Theme) {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* 保存できなくても表示は切り替わる */
  }
}

/** 最初の描画前に呼ぶ（index.html の読み込み中画面の色も合わせる） */
export function initTheme(): Theme {
  const theme = loadTheme();
  applyTheme(theme);
  return theme;
}
