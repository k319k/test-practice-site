// 画面の head は1か所で持つ。pages/index.server.ts と pages/[...slug].server.ts が
// 同じ内容を使う（URL パスを増やしても head がずれないように）。
import twUrl from "../index.css?url";
import cssUrl from "../styles.css?url";

export const pageHead = () => ({
  title: "テスト等練習サイト",
  // 旧 index.html にあった lang と charset を引き継ぐ（読み上げの言語判定に効く）
  htmlAttrs: { lang: "ja" },
  meta: [
    { charset: "utf-8" },
    { name: "viewport", content: "width=device-width, initial-scale=1.0, viewport-fit=cover" },
    { name: "color-scheme", content: "dark light" },
    { name: "theme-color", content: "#020617" },
    { name: "description", content: "短時間でも続けられる、教科共通の学習サイト。漢字・英単語を1セット5〜20問で練習します。" },
    // PWA（ホーム画面に追加して単体アプリのように開く）
    { name: "mobile-web-app-capable", content: "yes" },
    { name: "apple-mobile-web-app-capable", content: "yes" },
    { name: "apple-mobile-web-app-status-bar-style", content: "black" },
    { name: "apple-mobile-web-app-title", content: "テスト練習" },
  ],
  // Tailwind（index.css）→ アプリの自前CSS（styles.css）の順。
  // styles.css はレイヤーの外にあるので、どちらの順でも自前の指定が勝つ
  link: [
    { rel: "stylesheet", href: twUrl },
    { rel: "stylesheet", href: cssUrl },
    { rel: "manifest", href: "/manifest.webmanifest" },
    { rel: "icon", type: "image/png", sizes: "64x64", href: "/icons/favicon-64.png" },
    { rel: "icon", type: "image/png", sizes: "192x192", href: "/icons/icon-192.png" },
    { rel: "apple-touch-icon", sizes: "180x180", href: "/icons/apple-touch-icon.png" },
  ],
  script: [{ src: "/theme.js" }],
});
