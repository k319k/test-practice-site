// 第85回: ログイン中にバックアップを読み込むと、サーバの古い進捗が再読み込みで戻る不具合の回帰テスト
import { chromium } from "playwright";
import { dismissNotices } from "./helpers.mjs";
import { writeFileSync, unlinkSync } from "node:fs";

const BASE = process.env.BASE || "http://localhost:5180";
const browser = await chromium.launch();
let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log(`PASS ${name}`);
  else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? " :: " + detail : ""}`);
  }
}

const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
const page = await ctx.newPage();
page.on("dialog", (d) => d.accept());
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

await page.goto(BASE + "/login");
await page.waitForSelector('input[type="email"]');
await page.locator('input[type="email"]').first().fill("demo.student@example.com");
const resP = page.waitForResponse((r) => r.url().includes("/api/auth/email/start"));
await page.locator("#send-code").click();
const code = (await (await resP).json()).data.devCode;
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
await dismissNotices(page);

// 5問クイズを完了して進捗をサーバに同期する
await page.locator(".book-subject-card", { hasText: "英単語" }).first().click();
await page.locator(".book-row").first().click();
await page.waitForSelector(".setup-page");
await page.getByRole("button", { name: "5問", exact: true }).click();
await page.getByRole("button", { name: "選択式", exact: true }).click();
await page.locator("button", { hasText: /をはじめる/ }).last().click();
await page.waitForSelector(".prompt");
for (let i = 0; i < 5; i++) {
  await page.waitForTimeout(1350);
  await page.keyboard.press("1");
  await page.waitForSelector(".verdict");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
}
await page.waitForTimeout(1500);
const before = await page.evaluate(async () => {
  const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
  const r = await fetch("/api/progress");
  const j = await r.json();
  return { local: Object.keys(raw.progress ?? {}).length, server: (j.data?.entries ?? []).length };
});
check("ログイン中に解いた進捗が端末とサーバにある", before.local > 0 && before.server > 0, JSON.stringify(before));

// 空のバックアップを読み込む
const path = "/var/tmp/opencode/empty-backup.json";
writeFileSync(path, JSON.stringify({ version: 1, settings: {}, stars: {}, progress: {} }));
await page.goto(BASE + "/devices", { waitUntil: "networkidle" });
await dismissNotices(page);
await page.waitForSelector("#dev-data-title");
await page.locator('input[type="file"][accept*=".json"]').setInputFiles(path);
await page.waitForTimeout(900);
const afterImport = await page.evaluate(async () => {
  const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
  const r = await fetch("/api/progress");
  const j = await r.json();
  return {
    local: Object.keys(raw.progress ?? {}).length,
    server: (j.data?.entries ?? []).length,
    queue: (raw.queue ?? []).length,
    activeSession: raw.activeSession ?? null,
  };
});
check(
  "バックアップ読込で端末の進捗・未送信キュー・途中セットが消える",
  afterImport.local === 0 && afterImport.queue === 0 && afterImport.activeSession === null,
  JSON.stringify(afterImport),
);
check("バックアップ読込でサーバの古い進捗も消える", afterImport.server === 0, JSON.stringify(afterImport));

await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(1600);
await dismissNotices(page);
const afterReload = await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
  return Object.keys(raw.progress ?? {}).length;
});
check("再読み込みしても古い進捗が戻らない", afterReload === 0, String(afterReload));
check("ページエラーがない", errors.length === 0, JSON.stringify(errors));

unlinkSync(path);
await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);
