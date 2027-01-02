// 第91回: 通信失敗を ApiError に変換した後も、回線断・タイムアウトをオフライン表示（netDown）に反映する回帰テスト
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
const before = await page.locator(".footer-status").getAttribute("data-online").catch(() => "");
check("通常はオンライン表示", before === "true", String(before));

// navigator.onLine は true のまま、サーバーへの bootstrap だけ失敗させる（回線断・タイムアウト相当）
await page.route("**/api/bootstrap", (route) => route.abort());
await page.reload();
await page.waitForTimeout(1500);
const offline = await page.locator(".footer-status").getAttribute("data-online").catch(() => "");
const text = await page.locator(".footer-status").innerText().catch(() => "");
check("通信失敗時はオフライン表示になる", offline === "false" && text.includes("オフライン"), JSON.stringify({ offline, text }));

// 通信が戻ればオンラインに戻る
await page.unroute("**/api/bootstrap");
await page.reload();
await page.waitForTimeout(1500);
const back = await page.locator(".footer-status").getAttribute("data-online").catch(() => "");
check("通信が戻るとオンライン表示に戻る", back === "true", String(back));
check("画面エラーなし", errors.length === 0, JSON.stringify(errors));

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
