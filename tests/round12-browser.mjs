// 第89回: 漢字の書き取りで「わからない」を押したとき、正解が表示されない不具合の回帰テスト
import { chromium } from "playwright";
import { dismissNotices } from "./helpers.mjs";

const BASE = process.env.BASE || "http://localhost:5180";
let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log(`PASS ${name}`);
  else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? " :: " + detail : ""}`);
  }
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
const page = await ctx.newPage();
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

await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await page.locator(".book-row").first().click();
await page.waitForSelector(".setup-page");
await page.getByRole("button", { name: "5問", exact: true }).click();
await page.locator("button", { hasText: /をはじめる/ }).last().click();
await page.waitForSelector(".write-pad");

// 1問目: わからない → 正解が表示される
await page.getByRole("button", { name: "わからない" }).click();
await page.waitForSelector(".verdict");
const skipText = await page.locator(".verdict").innerText();
const skipAns = await page.locator(".verdict .verdict-row .ans").innerText().catch(() => "");
check("書き取りで「わからない」を押すと正解の行が出る", skipAns.trim().length > 0, JSON.stringify(skipText));
check("正解ラベルと答えが表示される", skipText.includes("正解") && skipAns.trim().length > 0, JSON.stringify({ skipText, skipAns }));
await page.keyboard.press("Enter");
await page.waitForTimeout(400);

// 2問目: 正解を見る →「書けた」の自己採点では、これまでどおり正解の行を重ねない
const prompt2 = await page.locator(".prompt").innerText();
const revealBtn = page.getByRole("button", { name: "正解を見る" });
await revealBtn.click();
await page.waitForSelector(".write-actions.is-scoring");
const revealText = await page.locator(".write-pad").innerText();
check("正解を見るで答えが表示される", revealText.trim().length > 0, revealText);
await page.getByRole("button", { name: /書けた/ }).first().click();
await page.waitForSelector(".verdict");
const verdictText = await page.locator(".verdict").innerText();
check("自己採点の判定では正解の行を重ねない", (await page.locator(".verdict .verdict-row .ans").count()) === 0, verdictText);
check("自己採点の見出しが出る", verdictText.includes("正解！") || verdictText.includes("おしい") || verdictText.includes("あやふや"), verdictText);
check("問題文は変わらない", (await page.locator(".prompt").innerText()) === prompt2);
check("画面エラーなし", errors.length === 0, JSON.stringify(errors));

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
