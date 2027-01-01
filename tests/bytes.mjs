// 受け取るファイルの大きさを実測する。合計と最大が 1MB 未満かを確かめる。
// 使い方: BASE=https://... node tests/bytes.mjs
import { chromium } from "playwright";
import { dismissNotices } from "./helpers.mjs";

const BASE = process.env.BASE ?? "http://localhost:5180";
const LIMIT = 1024 * 1024;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
await page.goto(BASE, { waitUntil: "networkidle" });
await dismissNotices(page);

// 1セット解いて、学習中の API 応答も測る（教材の取得・送信の応答を含める）
await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await page.locator(".book-row").first().click();
await page.getByRole("button", { name: "5問" }).click();
await page.getByRole("button", { name: "5問をはじめる" }).click();
for (let i = 0; i < 40; i++) {
  if (await page.locator(".score-hero").count()) break;
  if (await page.getByRole("button", { name: /結果を見る/ }).count()) {
    await page.getByRole("button", { name: /結果を見る/ }).click();
    await page.waitForTimeout(250);
    continue;
  }
  if (await page.locator(".verdict").count()) {
    await page.getByRole("button", { name: /次へ/ }).click();
    await page.waitForTimeout(120);
    continue;
  }
  if (await page.locator(".choice").count()) {
    await page.locator(".choice").first().click();
    await page.waitForSelector(".verdict");
    continue;
  }
  await page.waitForTimeout(200);
}
await page.waitForTimeout(800);

const rows = await page.evaluate(() =>
  performance
    .getEntriesByType("resource")
    .map((e) => ({
      name: new URL(e.name).pathname,
      type: e.initiatorType || "other",
      bytes: e.encodedBodySize ?? 0,
      transfer: e.transferSize ?? 0,
    }))
    .filter((r) => r.bytes > 0 || /\.(js|css)$/.test(r.name)),
);
await browser.close();

const total = rows.reduce((n, r) => n + r.bytes, 0);
const max = rows.reduce((a, b) => (b.bytes > a.bytes ? b : a), rows[0] ?? { name: "-", bytes: 0, type: "-" });
const byType = {};
for (const r of rows) {
  const t = r.type === "script" || r.type === "link" || r.type === "css" ? "画面のファイル" : r.type === "fetch" || r.type === "xmlhttprequest" ? "API の応答" : r.type;
  byType[t] = (byType[t] ?? 0) + r.bytes;
}

console.log(`受け取ったファイル: ${rows.length}件・合計 ${total.toLocaleString()}B（${(total / 1024).toFixed(1)}KB）`);
for (const [t, n] of Object.entries(byType).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${t}: ${n.toLocaleString()}B`);
}
console.log("大きい順:");
for (const r of [...rows].sort((a, b) => b.bytes - a.bytes).slice(0, 8)) {
  console.log(`  ${String(r.bytes).padStart(7)}B  ${r.type.padEnd(12)} ${r.name}`);
}
const over = rows.filter((r) => r.bytes >= LIMIT);
if (over.length) {
  console.log(`FAIL 1MB 以上の応答: ${over.map((r) => `${r.name} ${r.bytes}B`).join(", ")}`);
  process.exit(1);
}
console.log(`ALL PASS（最大 ${max.bytes.toLocaleString()}B: ${max.name}、上限 ${LIMIT.toLocaleString()}B）`);
