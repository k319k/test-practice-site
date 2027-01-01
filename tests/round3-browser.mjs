// 第78回の回帰テスト: 完了したセットが「学習中」として復活しないこと
// 使い方: BASE=http://localhost:5180 node tests/round3-browser.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:5180";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log(`PASS ${name}`);
  else { failures++; console.log(`FAIL ${name} ${extra}`); }
};
const browser = await chromium.launch();

async function settle(page) {
  await page.waitForTimeout(300);
  if (await page.locator(".notice-popup .btn").count()) {
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
}

async function answerFive(page) {
  await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-main");
  await page.getByRole("button", { name: "5問" }).click();
  await page.getByRole("button", { name: "5問をはじめる" }).click();
  await page.waitForSelector(".prompt");
  for (let i = 0; i < 5; i++) {
    await page.waitForSelector(".write-reveal");
    await page.locator(".write-reveal").click();
    await page.getByRole("button", { name: /○ 書けた/ }).first().click();
    await page.waitForSelector(".verdict");
    await page.getByRole("button", { name: /結果を見る|次へ/ }).click();
    await page.waitForTimeout(250);
  }
  await page.waitForURL("**/result", { timeout: 5000 });
}

const activeSession = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("tps:v1") ?? "{}").activeSession ?? null);

// ── 1: 結果画面からサイドバーのホームへ移っても、完了セットが学習中に戻らない ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  await answerFive(page);
  check("完了直後は activeSession が空", (await activeSession(page)) === null);
  await page.locator(".sidenav-link", { hasText: "ホーム" }).click();
  await page.waitForTimeout(400);
  check("結果→サイドバーホームでホームに戻る", new URL(page.url()).pathname === "/");
  const saved = await activeSession(page);
  check("完了済みセットはサイドバー移動後も activeSession に残らない", saved === null, JSON.stringify(saved));
  const startText = (await page.locator(".home-start").innerText().catch(() => "")).trim();
  check("ホームに「続きから始める」が出ない", !startText.includes("続きから"), startText);
  await ctx.close();
}

// ── 2: 結果画面のホームボタンでも同じく残らない ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  await answerFive(page);
  await page.locator("main").getByRole("button", { name: "ホーム", exact: true }).click();
  await page.waitForTimeout(400);
  const saved = await activeSession(page);
  check("結果→ホームボタンでも activeSession が残らない", saved === null, JSON.stringify(saved));
  const startText = (await page.locator(".home-start").innerText().catch(() => "")).trim();
  check("ホームボタン経由でも「続きから始める」が出ない", !startText.includes("続きから"), startText);
  await ctx.close();
}

console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
await browser.close();
process.exit(failures === 0 ? 0 : 1);
