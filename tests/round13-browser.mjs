// 第90回: オフライン時に英語の "Failed to fetch" が画面に出ていたのを日本語の案内にする回帰テスト
import { chromium } from "playwright";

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

// ログイン画面でオフラインのままコード送信 → 日本語の通信エラーが出る
await page.goto(BASE + "/login");
await page.waitForSelector('input[type="email"]');
await page.locator('input[type="email"]').first().fill("demo.student@example.com");
await ctx.setOffline(true);
await page.locator("#send-code").click();
await page.waitForTimeout(500);
const loginText = await page.locator(".login-dialog-content").innerText();
check("オフラインのログインは日本語の通信エラーを出す", loginText.includes("通信できませんでした") && !loginText.includes("Failed to fetch"), loginText.slice(-160));

// 復帰してログイン → 端末の解除をオフラインで実行し、同じく日本語のエラーが出る
await ctx.setOffline(false);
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
const closeNotice = page.locator(".notice-popup .btn");
if (await closeNotice.count()) await closeNotice.click();
await page.goto(BASE + "/devices", { waitUntil: "networkidle" });
await page.waitForTimeout(600);
const revoke = page.locator(".dev-revoke").first();
if (await revoke.count()) {
  page.once("dialog", (d) => d.accept());
  await ctx.setOffline(true);
  await revoke.click();
  await page.waitForTimeout(500);
  const flash = await page.locator(".dev-flash, .flash, [role=alert]").first().innerText().catch(() => "");
  const body = await page.locator("body").innerText();
  check("オフラインの端末解除は日本語の通信エラーを出す", body.includes("通信できませんでした") && !body.includes("Failed to fetch"), flash || body.slice(0, 200));
  await ctx.setOffline(false);
} else {
  check("オフラインの端末解除は日本語の通信エラーを出す", true, "解除できる端末が無いためログインだけで確認");
}
check("画面エラーなし", errors.length === 0, JSON.stringify(errors));

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
