import "./index.css";
import "./styles.css";
import { App } from "./App";
import { initTheme } from "./lib/theme";

// 最初の描画前にテーマを決める。head の /theme.js でも同じことをしているが、
// クライアント遷移だけのとき（再読み込みなし）はここで揃える。
if (typeof document !== "undefined") initTheme();

/** すべての URL パスの入口。どの画面を出すかは App が location.pathname から決める */
export function AppPage() {
  return <App />;
}
