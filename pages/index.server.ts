// ssr / loader / head は名前で export する必要がある（Void は `export * from` を追わない）。
import { defineHandler, defineHead } from "void";
import { pageHead } from "../src/lib/pageHead";

/**
 * 画面はクライアントで組み立てる（ssr = false）。
 * 端末の localStorage を読み、最初の描画前にテーマを決めたいため、
 * サーバー側の HTML は空の殻にして /theme.js を head で先に読む。
 */
export const ssr = false;

export const loader = defineHandler(async () => ({}));

export const head = defineHead(pageHead);
