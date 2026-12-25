// 画面テーマ。自動（端末の設定に従う）／ダーク／ライトの3択で、既定は自動。
// applyTheme を最初の描画前に呼ぶので、切り替え時のちらつきは出ない。
export type ThemeMode = "auto" | "dark" | "light";
export type Theme = "dark" | "light";

const KEY = "tps:theme";
const QUERY = "(prefers-color-scheme: dark)";

export function loadTheme(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark" || v === "auto") return v;
  } catch {
    /* 保存不可（プライベートモード等）でも既定で動かす */
  }
  return "auto";
}

/** 自動のときは端末の設定を見る。端末が対応していなければライト */
export function resolveTheme(mode: ThemeMode): Theme {
  if (mode !== "auto") return mode;
  try {
    return window.matchMedia(QUERY).matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(mode: ThemeMode) {
  const root = document.documentElement;
  const theme = resolveTheme(mode);
  root.dataset.theme = theme;
  root.dataset.themeMode = mode;
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f8fafc" : "#020617");
  return theme;
}

export function saveTheme(mode: ThemeMode) {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* 保存できなくても表示は切り替わる */
  }
}

/** 自動のときだけ端末の切り替えに追随する。戻り値は解除関数 */
export function watchTheme(mode: ThemeMode, onChange: () => void): () => void {
  if (mode !== "auto") return () => undefined;
  let mq: MediaQueryList | null = null;
  try {
    mq = window.matchMedia(QUERY);
  } catch {
    return () => undefined;
  }
  mq.addEventListener("change", onChange);
  return () => mq?.removeEventListener("change", onChange);
}

/** 最初の描画前に呼ぶ（index.html の読み込み中画面の色も合わせる） */
export function initTheme(): ThemeMode {
  const mode = loadTheme();
  applyTheme(mode);
  return mode;
}
