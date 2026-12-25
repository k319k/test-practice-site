// 選択肢付きCSV（学校のテストと同じ4択）の画面テスト。
// 使い方: npm run dev を起動し、BASE=http://localhost:5180 CHROME=/usr/bin/chromium node tests/choices-browser.mjs
import { chromium } from "playwright";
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
  await page.waitForSelector('input[type="email"]');
  await page.locator('input[type="email"]').first().fill(email);
  const p = page.waitForResponse((r) => r.url().includes("/api/auth/email/start"));
  await page.locator("#send-code").click();
  const code = (await (await p).json()).data.devCode;
  await page.locator(".code-input").fill(code);
  await page.locator("#login-submit").click();
  await page.waitForTimeout(1200);
  if (await page.locator("#consent").count()) {
    await page.locator("#consent-terms").check();
    const no = page.locator('input[name="research-consent-choice"][value="no"]');
    if (await no.count()) await no.check();
    await page.locator("#consent-accept").click();
    await page.waitForSelector("#consent", { state: "detached" });
  }
  await page.waitForTimeout(800);
  if (await page.locator(".notice-popup .btn").count()) {
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
}

// ── 教員：CSVファイルを選んで取り込む ──
resetLimits();
const t = await newPage();
await login(t, "demo.teacher@example.com");
await t.goto(BASE + "/teacher");
await t.waitForSelector("#import-csv-file");
const importPanel = t.locator(".panel", { has: t.locator("#import-csv-file") });
await t.locator("#import-csv-file").setInputFiles(CSV_PATH);
await t.locator("#import-csv-id").fill(BOOK_ID);
await t.locator("#import-csv-title").fill("ターゲット1900 4択");
await t.waitForFunction(() => document.querySelector("#import-csv-id")?.value === "target1900");
const csvText = readFileSync(CSV_PATH, "utf8");
const taValue = await importPanel.locator("textarea").inputValue();
check("CSVファイルを選ぶと本文と教材ID・題名が入る", taValue.length > 1000 && taValue === csvText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"), `${taValue.length}`);
await t.locator("#import-preview").click();
await importPanel.locator(".notice").filter({ hasText: "差分を確認してください" }).waitFor({ timeout: 15000 });
const previewText = await importPanel.innerText();
check("CSVから300問・セクション1〜3を差分確認できる", previewText.includes("追加 300 件") && previewText.includes("CSV: 300問") && previewText.includes("セクション1・2・3（3区切り）"), previewText.slice(0, 300));
t.once("dialog", (d) => d.accept());
await t.locator("#import-commit").click();
await importPanel.locator(".notice").filter({ hasText: "取り込みました" }).waitFor({ timeout: 20000 });
check("CSVを教材として保存できる", (await importPanel.innerText()).includes("取り込みました"));

// ── 生徒：教材を選び、セクション単位で範囲を選び、4択で答える ──
resetLimits();
const s = await newPage();
await login(s, "demo.student@example.com");
await s.locator(".subject-tile", { hasText: "英単語" }).click();
await s.getByRole("button", { name: "範囲をえらぶ" }).click();
await s.locator(".range-chip").first().waitFor();
const chipTexts = await s.locator(".range-chip").allInnerTexts();
const chips = chipTexts.map((x) => x.replace(/\s+/g, " ").trim());
check("範囲はCSVのSection単位（100問ずつ3区切り）で選べる", chips.length === 3 && chips.every((c, i) => c.includes(`セクション${i + 1}`) && /\b100\b/.test(c)), JSON.stringify(chips));
// セクション1だけ残す
await s.locator(".range-chip").nth(1).click();
await s.locator(".range-chip").nth(2).click();
const startBtn = s.locator("button", { hasText: /をはじめる|選んでください/ }).last();
await startBtn.click();
await s.locator(".choice").first().waitFor({ timeout: 15000 });

const prompt1 = (await s.locator(".prompt").first().innerText()).trim();
const item1 = expected.get(prompt1);
const shown1 = [];
for (const el of await s.locator(".choice > span:nth-child(2)").allInnerTexts()) shown1.push(el.trim());
check("出題はCSVの4択を並び順のまま表示する", !!item1 && JSON.stringify(shown1) === JSON.stringify(item1.choices), `${prompt1}: ${JSON.stringify(shown1)}`);
check("セクション1だけを出題する", !!item1 && item1.no >= 1 && item1.no <= 100, `${prompt1} no=${item1?.no}`);
await s.locator(".choice").nth(item1.index - 1).click();
await s.locator(".verdict").waitFor();
const verdict1 = await s.locator(".verdict").innerText();
check("正解を選ぶと正解と判定され、意味が表示される", verdict1.includes("正解") && (await s.locator(".quiz-shell").innerText()).includes(item1.explanation), verdict1.slice(0, 120));

// 次の問題でわざと誤答を選ぶ
await s.locator("button", { hasText: /次の問題|つぎへ|次へ/ }).first().click();
await s.waitForFunction((prev) => {
  const el = document.querySelector(".prompt");
  return el && el.textContent.trim() !== prev;
}, prompt1);
const prompt2 = (await s.locator(".prompt").first().innerText()).trim();
const item2 = expected.get(prompt2);
const wrongIndex = item2.index === 1 ? 2 : 1;
await s.locator(".choice").nth(wrongIndex - 1).click();
await s.locator(".verdict").waitFor();
const body2 = await s.locator(".quiz-shell").innerText();
check("誤答を選ぶとおしいと表示し、正解の選択肢を示す", /おしい/.test(body2) && (await s.locator(".choice.correct").count()) === 1, body2.slice(0, 200));

await browser.close();
check("JSエラーなし", errors.length === 0, errors.join(" | "));
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
