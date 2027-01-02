// 第83回: オフライン中にログアウトしても、オンラインに戻って再読み込みしたとき
// サーバの古いセッションでログイン状態が復活しないこと
import { chromium } from "playwright";
import { dismissNotices } from "./helpers.mjs";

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
await page.goto(BASE + "/devices", { waitUntil: "networkidle" });
await dismissNotices(page);
await page.waitForSelector("#dev-data-title");
const before = await page.evaluate(async () => (await fetch("/api/progress")).status);
check("ログイン中は /api/progress が 200", before === 200, String(before));

await ctx.setOffline(true);
await page.getByRole("button", { name: "ログアウト" }).first().click();
await page.waitForTimeout(1200);
check("オフラインでも画面はログアウト状態になる", (await page.locator(".sidenav-login, .topbar-login").count()) > 0);
const flag = await page.evaluate(() => localStorage.getItem("tps:logout-pending"));
check("オフラインのログアウトはサーバ失効の再試行を予約する", flag === "1", String(flag));

await ctx.setOffline(false);
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(1600);
await dismissNotices(page);
const loggedInAfter = await page.locator(".sidenav-user").count();
const loginLinks = await page.locator(".sidenav-login, .topbar-login").count();
check("オンライン復帰後の再読み込みでログイン状態が戻らない", loggedInAfter === 0 && loginLinks > 0, JSON.stringify({ loggedInAfter, loginLinks }));
const statusAfter = await page.evaluate(async () => (await fetch("/api/progress")).status);
check("再読み込み後は /api/progress が 401", statusAfter === 401, String(statusAfter));
const flagAfter = await page.evaluate(() => localStorage.getItem("tps:logout-pending"));
check("サーバ失効が済んだら再試行フラグが消える", flagAfter === null, String(flagAfter));

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);
