import "../src/index.css";
import "../src/styles.css";
import { App } from "../src/App";
import { initTheme } from "../src/lib/theme";

// 最初の描画前にテーマを決める。head の /theme.js でも同じことをしているが、
// クライアント遷移だけのとき（再読み込みなし）はここで揃える。
if (typeof document !== "undefined") initTheme();

/**
 * アプリ全体は1枚のクライアントアプリ。画面の切替は App の中の状態で行う
 * （Void のルーティングは入口の1枚だけを使い、API は routes/ が受ける）。
 */
export default function IndexPage() {
  return <App />;
}
