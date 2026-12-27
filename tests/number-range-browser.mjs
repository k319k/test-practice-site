// セット設定の範囲を番号（開始・終了）で指定する画面テスト。
// 使い方: npm run dev を起動し、BASE=http://localhost:5180 CHROME=/usr/bin/chromium node tests/number-range-browser.mjs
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
try { execSync('npx void db execute "delete from rate_limits"', { stdio: "ignore" }); } catch { /* 本番相手では実行しない */ }
const parsed = parseChoiceCsv(readFileSync(CSV_PATH, "utf8"), { id: BOOK_ID, title: "ターゲット1900 4択" });
if (!parsed.ok) { console.log("FAIL: CSVを読めない", parsed.message); process.exit(1); }
const byNo = new Map(parsed.book.items.map((it) => [it.no, it]));

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/40[014]|409/.test(m.text())) errors.push("console: " + m.text()); });

await page.goto(BASE + "/login");
await page.waitForSelector('input[type="email"]');
await page.locator('input[type="email"]').first().fill("demo.student@example.com");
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

const startButton = () => page.locator(".setup-foot button.btn");
async function openSetup() {
  await page.goto(BASE + "/setup?book=" + BOOK_ID);
  await page.waitForSelector("#range-from");
}

await openSetup();
check("範囲に番号の入力欄がある", await page.locator("#range-from").count() === 1 && await page.locator("#range-to").count() === 1);
check("番号の範囲ヒントが出る", (await page.locator(".setup-main").innerText()).includes("番号は 1〜300 です。"), (await page.locator(".setup-main").innerText()).slice(0, 200));

await page.locator("#range-from").fill("51");
await page.locator("#range-to").fill("60");
check("番号で絞ると対象件数が変わる", (await page.locator(".range-head").innerText()).includes("いまの対象: 10項目"), await page.locator(".range-head").innerText());
check("サマリーに番号範囲が出る", (await page.locator(".setup-summary").innerText()).includes("51〜60"), await page.locator(".setup-summary").innerText());
check("番号範囲で開始できる", await startButton().isEnabled());
await startButton().click();
await page.locator(".choice").first().waitFor({ timeout: 15000 });
const prompt = (await page.locator(".prompt").first().innerText()).trim();
const match = [...byNo.values()].find((it) => it.prompt === prompt);
check("出題される問題が指定した番号の中にある", !!match && match.no >= 51 && match.no <= 60, `${prompt} / no=${match?.no}`);

await openSetup();
await page.locator("#range-from").fill("200");
await page.locator("#range-to").fill("100");
check("開始が終了より大きいとエラーを出す", (await page.locator(".setup-main").innerText()).includes("開始番号は終了番号以下にしてください。"));
check("開始が終了より大きいと開始できない", !(await startButton().isEnabled()));

await page.locator("#range-from").fill("290");
await page.locator("#range-to").fill("");
check("開始だけでも絞れる", (await page.locator(".range-head").innerText()).includes("いまの対象: 11項目"), await page.locator(".range-head").innerText());
check("開始だけのサマリーが末尾までを表す", (await page.locator(".setup-summary").innerText()).includes("290〜300"), await page.locator(".setup-summary").innerText());

await page.locator(".btn-link", { hasText: "範囲をえらぶ" }).click();
await page.locator(".range-chip").first().click();
check("区切りを選ぶと番号指定が解除される", await page.locator("#range-from").inputValue() === "" && await page.locator("#range-to").inputValue() === "");
check("区切り選択のサマリーに戻る", (await page.locator(".setup-summary").innerText()).includes("2区切り"), await page.locator(".setup-summary").innerText());

await page.locator(".seg button", { hasText: "全体" }).click();
check("全体に戻すと番号欄も空になる", await page.locator("#range-from").inputValue() === "" && (await page.locator(".setup-summary").innerText()).includes("全体"));

await page.setViewportSize({ width: 375, height: 667 });
await openSetup();
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check("375px幅でも横にはみ出さない", overflow <= 0, `overflow=${overflow}`);
const box = await page.locator("#range-to").boundingBox();
check("375px幅でも番号入力欄が画面内にある", !!box && box.x >= 0 && box.x + box.width <= 375, JSON.stringify(box));

await browser.close();
check("JSエラーなし", errors.length === 0, errors.join(" | "));
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
