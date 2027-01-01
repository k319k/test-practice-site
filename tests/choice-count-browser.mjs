// 教材ごとの出題形式（4択・6択）の画面テスト。
// 使い方: npm run dev を起動し、BASE=http://localhost:5180 CHROME=/usr/bin/chromium node tests/choice-count-browser.mjs
import { chromium } from "playwright";
import { dismissNotices } from "./helpers.mjs";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseChoiceCsv } from "../src/lib/csvBook.ts";

const CSV_PATH = process.env.CSV ?? "/var/lib/openbot/OpenBot/Shared/Transfers/eb57a7e5-0223-4938-b8d2-88ef6a14dd6a/target1900_4choice_1-300.csv";
const BASE = process.env.BASE ?? "http://localhost:5180";
const BOOK_ID = "target1900";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};
if (!existsSync(CSV_PATH)) {
  console.log("SKIP: CSVがないため実行しません", CSV_PATH);
  process.exit(0);
}

const resetLimits = () => { try { execSync('npx void db execute "delete from rate_limits"', { stdio: "ignore" }); } catch { /* 本番相手では実行しない */ } };
resetLimits();

const parsed = parseChoiceCsv(readFileSync(CSV_PATH, "utf8"), { id: BOOK_ID, title: "ターゲット1900 4択" });
if (!parsed.ok) { console.log("FAIL: CSVを読めない", parsed.message); process.exit(1); }
const expected = new Map(parsed.book.items.map((it) => [it.prompt, { ...it, index: it.choices.indexOf(it.answer) + 1 }]));

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];
async function newPage(vp = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport: vp, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/40[014]|409/.test(m.text())) errors.push("console: " + m.text()); });
  return page;
}
async function login(page, email) {
  await page.goto(BASE + "/login");
  await dismissNotices(page);
  await page.waitForSelector('input[type="email"]');
  await page.locator('input[type="email"]').first().fill(email);
  const p = page.waitForResponse((r) => r.url().includes("/api/auth/email/start"));
  await page.locator("#send-code").click();
  const code = (await (await p).json()).data.devCode;
  await page.locator(".code-input").fill(code);
  await page.locator("#login-submit").click();
  await page.waitForTimeout(1200);
  if (await page.locator("#consent").count()) {
    await page.locator("#consent-terms").click();
    const no = page.locator('button.radio-card[data-value="no"]');
    if (await no.count()) await no.click();
    await page.locator("#consent-accept").click();
    await page.waitForSelector("#consent", { state: "detached" });
  }
  await page.waitForTimeout(800);
  if (await page.locator(".notice-popup .btn").count()) {
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
}

// ── 教員：CSVを取り込み、教材の出題形式を4択に設定する ──
resetLimits();
const t = await newPage();
await login(t, "demo.teacher@example.com");
await t.goto(BASE + "/teacher");
  await dismissNotices(t);
await t.waitForSelector("#import-csv-file");
const importPanel = t.locator(".panel", { has: t.locator("#import-csv-file") });
await t.locator("#import-csv-file").setInputFiles(CSV_PATH);
await t.locator("#import-csv-id").fill(BOOK_ID);
await t.locator("#import-csv-title").fill("ターゲット1900 4択");
await t.waitForFunction(() => document.querySelector("#import-csv-id")?.value === "target1900");
await t.locator("#import-preview").click();
await importPanel.locator(".notice").filter({ hasText: "差分を確認してください" }).waitFor({ timeout: 15000 });
t.once("dialog", (d) => d.accept());
await t.locator("#import-commit").click();
await importPanel.locator(".notice").filter({ hasText: "取り込みました" }).waitFor({ timeout: 20000 });

await t.reload();
  await dismissNotices(t);
await t.waitForSelector("#question-book");
await t.locator("#question-book").selectOption(BOOK_ID);
await t.waitForSelector("#book-choice-count-4");
await t.locator("#book-choice-count-4").click();
await t.locator(".notice").filter({ hasText: "出題形式を4択に保存しました" }).waitFor({ timeout: 10000 });
check("教員画面で教材を4択に設定できる", await t.locator("#book-choice-count-4").getAttribute("aria-pressed") === "true");

// ── 生徒：設定が4択として反映され、セット開始時に6択へ切り替えられる ──
resetLimits();
const s = await newPage();
await login(s, "demo.student@example.com");
async function openTargetBook() {
  await s.locator(".book-subject-card", { hasText: "英単語" }).click();
  await s.locator(".book-row", { hasText: "ターゲット1900 4択" }).click();
  await s.waitForSelector('div[role="group"][aria-label="選択肢の数"]');
}
await openTargetBook();
check("生徒のセット設定に教材の4択設定が反映される", await s.locator('div[role="group"][aria-label="選択肢の数"] button', { hasText: "4択" }).getAttribute("aria-pressed") === "true");
await s.locator("button", { hasText: "10問をはじめる" }).click();
await s.locator(".choice").first().waitFor({ timeout: 15000 });
const prompt4 = (await s.locator(".prompt").first().innerText()).trim();
const item4 = expected.get(prompt4);
const shown4 = [];
for (const el of await s.locator(".choice > span:nth-child(2)").allInnerTexts()) shown4.push(el.trim());
check("4択では選択肢が4つでCSVの並び順のまま", !!item4 && shown4.length === 4 && JSON.stringify(shown4) === JSON.stringify(item4.choices), `${prompt4}: ${JSON.stringify(shown4)}`);

// 6択に切り替えて開始する（ページを開き直す）
await s.goto(BASE + "/");
  await dismissNotices(s);
await openTargetBook();
await s.locator('div[role="group"][aria-label="選択肢の数"] button', { hasText: "6択" }).click();
check("セット設定で6択を選べる", await s.locator('div[role="group"][aria-label="選択肢の数"] button', { hasText: "6択" }).getAttribute("aria-pressed") === "true");
await s.locator("button", { hasText: "10問をはじめる" }).click();
await s.locator(".choice").first().waitFor({ timeout: 15000 });
const prompt6 = (await s.locator(".prompt").first().innerText()).trim();
const item6 = expected.get(prompt6);
const shown6 = [];
for (const el of await s.locator(".choice > span:nth-child(2)").allInnerTexts()) shown6.push(el.trim());
check("6択では明示的な4択に候補を2つ補って6つ表示する", !!item6 && shown6.length === 6 && new Set(shown6).size === 6 && item6.choices.every((c) => shown6.includes(c)), `${prompt6}: ${JSON.stringify(shown6)}`);
check("6択でも正解の選択肢を含む", !!item6 && shown6.includes(item6.answer), `${item6?.answer}`);

await browser.close();
check("JSエラーなし", errors.length === 0, errors.join(" | "));
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
