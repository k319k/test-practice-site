import { defineHandler, defineHead } from "void";
// CSS はビルド後の実ファイル URL を head に入れる。ssr = false（クライアント描画の殻）だと
// Void はページの import から stylesheet を拾わないため、明示しないと本番で素の HTML になる
// （実測: 本番 HTML に link が無く、PC 幅でナビが崩れた）。
import twUrl from "../src/index.css?url";
import cssUrl from "../src/styles.css?url";

/**
 * 画面はクライアントで組み立てる（ssr = false）。
 * 端末の localStorage を読み、最初の描画前にテーマを決めたいため、
 * サーバー側の HTML は空の殻にして /theme.js を head で先に読む。
 */
export const ssr = false;

export const loader = defineHandler(async () => ({}));

export const head = defineHead(() => ({
  title: "テスト等練習サイト",
  // 旧 index.html にあった lang と charset を引き継ぐ（読み上げの言語判定に効く）
  htmlAttrs: { lang: "ja" },
  meta: [
    { charset: "utf-8" },
    { name: "viewport", content: "width=device-width, initial-scale=1.0, viewport-fit=cover" },
    { name: "color-scheme", content: "dark light" },
    { name: "theme-color", content: "#020617" },
    { name: "description", content: "短時間でも続けられる、教科共通の学習サイト。漢字・英単語を1セット5〜20問で練習します。" },
  ],
  // Tailwind（index.css）→ アプリの自前CSS（styles.css）の順。
  // styles.css はレイヤーの外にあるので、どちらの順でも自前の指定が勝つ
  link: [
    { rel: "stylesheet", href: twUrl },
    { rel: "stylesheet", href: cssUrl },
  ],
  script: [{ src: "/theme.js" }],
}));
