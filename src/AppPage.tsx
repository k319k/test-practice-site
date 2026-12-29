import "./index.css";
import "./styles.css";
import { App } from "./App";
import { initTheme } from "./lib/theme";

// 最初の描画前にテーマを決める。head の /theme.js でも同じことをしているが、
// クライアント遷移だけのとき（再読み込みなし）はここで揃える。
if (typeof document !== "undefined") initTheme();

// PWA の Service Worker を登録する（本番の静的配信だけ。開発サーバーでは HMR を邪魔しないよう登録しない）
if (import.meta.env.PROD && typeof window !== "undefined" && "serviceWorker" in navigator) {
  const register = () => {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch(() => {
        // 登録できなくても画面はそのまま使える
      });
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

/** すべての URL パスの入口。どの画面を出すかは App が location.pathname から決める */
export function AppPage() {
  return <App />;
}
