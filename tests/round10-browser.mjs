// 第87回: 設定シート内のキー操作で出題が進む不具合と、タイマー分数入力を空にすると1へ戻る不具合の回帰テスト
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

await page.locator(".book-subject-card", { hasText: "英単語" }).first().click();
await page.locator(".book-row").first().click();
await page.waitForSelector(".setup-page");
await page.getByRole("button", { name: "5問", exact: true }).click();
await page.getByRole("button", { name: "選択式", exact: true }).click();
await page.locator("button", { hasText: /をはじめる/ }).last().click();
await page.waitForSelector(".prompt");
await page.waitForTimeout(1350);
const p0 = await page.locator(".prompt").innerText();
await page.keyboard.press("1");
await page.waitForSelector(".verdict");

// 設定シートを開いて Escape で閉じても、同じ問題の判定表示のまま
await page.locator(".quiz-settings").click();
await page.waitForSelector('[role="dialog"]');
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
const afterEsc = {
  prompt: await page.locator(".prompt").innerText().catch(() => ""),
  verdict: await page.locator(".verdict").count(),
  dialog: await page.locator('[role="dialog"]').count(),
};
check("設定を Escape で閉じても同じ問題のまま", afterEsc.prompt === p0 && afterEsc.verdict === 1 && afterEsc.dialog === 0, JSON.stringify({ p0, afterEsc }));

// 設定を開き、タイマーの学習時間を空にしてから 12 を打ち直せる
await page.locator(".quiz-settings").click();
await page.waitForSelector('[role="dialog"]');
const input = page.locator('[role="dialog"] input[type="number"]').first();
await input.waitFor();
const beforeVal = await input.inputValue();
await input.click();
await page.keyboard.press("Control+A");
await page.keyboard.press("Backspace");
await page.waitForTimeout(150);
const afterClear = await input.inputValue();
check("タイマー入力欄を空にできる", afterClear === "" && beforeVal !== "", JSON.stringify({ beforeVal, afterClear }));
await page.keyboard.type("12");
await page.waitForTimeout(200);
const afterType = await input.inputValue();
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("tps:v1") ?? "{}").settings?.timerBySubject?.kanji?.workMin);
check("打ち直した 12 がそのまま入る", afterType === "12" && stored === 12, JSON.stringify({ afterType, stored }));

// 入力欄で Enter を押しても、判定画面のまま次へ進まない
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
check("設定の入力欄で Enter を押しても問題が進まない", (await page.locator(".prompt").innerText()) === p0 && (await page.locator(".verdict").count()) === 1);

// 範囲外（999）は blur で上限 120 に丸めて、打っている間は入力を消さない
await input.click();
await page.keyboard.press("Control+A");
await page.keyboard.type("999");
await page.waitForTimeout(150);
const typing999 = await input.inputValue();
await page.keyboard.press("Enter");
await page.waitForTimeout(200);
const clamped = await input.inputValue();
check("範囲外は入力中そのまま、確定で上限に丸める", typing999 === "999" && clamped === "120", JSON.stringify({ typing999, clamped }));

await page.keyboard.press("Escape");
await page.waitForTimeout(300);
check("設定を閉じた後も判定表示が残る", (await page.locator(".verdict").count()) === 1 && (await page.locator(".prompt").innerText()) === p0);

// 判定後に設定を開いたまま Enter 等で次へは進まないので、閉じたあとは普通に進める
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
check("設定を閉じたあとは Enter で次へ進める", (await page.locator(".prompt").innerText()) !== p0);
check("画面エラーなし", errors.length === 0, JSON.stringify(errors));

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
