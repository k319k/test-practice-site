// ssr / loader / head は名前で export する必要がある（Void は `export * from` を追わない）。
// 中身は index.server.ts と同じ。URL パスを増やしても head と CSS の link は揃う。
import { defineHandler, defineHead } from "void";
import { pageHead } from "../src/lib/pageHead";

export const ssr = false;

export const loader = defineHandler(async () => ({}));

export const head = defineHead(pageHead);
