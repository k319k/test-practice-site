// URL パス・戻る操作・オフライン表示の誤判定を、本番でもローカルでも確かめる。
// 使い方: BASE=https://... node tests/paths.mjs
import { chromium } from "playwright";
import { dismissNotices } from "./helpers.mjs";

const BASE = process.env.BASE ?? "http://localhost:5180";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log(`PASS ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name} ${extra}`);
  }
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const path = () => new URL(page.url()).pathname;

await page.goto(BASE, { waitUntil: "networkidle" });
await dismissNotices(page);
await page.waitForSelector(".book-subject-card");
check("home URL is /", path() === "/", page.url());

// PC の左バー
const side = await page.evaluate(() => {
  const n = document.querySelector(".sidenav");
  const m = document.querySelector("main");
  const b = n.getBoundingClientRect();
  return { display: getComputedStyle(n).display, x: Math.round(b.x), w: Math.round(b.width), mainX: Math.round(m.getBoundingClientRect().x) };
});
check("left bar is on the PC screen", side.display !== "none" && side.w > 150 && side.x === 0, JSON.stringify(side));
check("main starts right of the bar", side.mainX >= side.w, JSON.stringify(side));

// 行き先と URL が対応する
await page.locator(".sidenav-link", { hasText: "記録" }).first().click();
await page.waitForSelector(".bar-chart");
check("record opens at /progress", path() === "/progress", page.url());
check("tab title is 記録", (await page.title()).startsWith("記録"), await page.title());
await page.goBack();
await page.waitForSelector(".book-subject-card");
check("back returns to /", path() === "/", page.url());

// 教材の設定は URL に載り、再読み込みでも同じ画面
await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await page.locator(".book-row").first().click();
await page.waitForSelector(".seg");
const setupPath = path() + new URL(page.url()).search;
check("setup keeps the book in the URL", path() === "/setup" && /book=/.test(setupPath), setupPath);
await page.reload({ waitUntil: "networkidle" });
await dismissNotices(page);
await page.waitForSelector(".seg");
check("setup survives a reload", path() === "/setup" && (await page.locator(".seg").count()) > 0, page.url());

// 直リンク
for (const [p, heading] of [
  ["/devices", "この端末の記録"],
  ["/ranking", "学習量ランキング"],
  ["/my", "自分で問題を作る"],
  ["/login", "記録を残す"],
]) {
  await page.goto(BASE + p, { waitUntil: "networkidle" });
  await dismissNotices(page);
  await page.waitForTimeout(300);
  const h = await page.locator("main h1, main h2").first().innerText().catch(() => "");
  const okLogin = p === "/login" && (await page.locator(".login-dialog").count()) > 0;
  check(`${p} opens directly`, path() === p && (okLogin || h.includes(heading)), `path=${path()} h=${h}`);
}
await page.goto(BASE + "/quiz", { waitUntil: "networkidle" });
await dismissNotices(page);
await page.waitForTimeout(400);
check("quiz without state goes home", path() === "/", page.url());

// 未ログインの 401 でオフラインにしない（2026-12-12 に直した不具合）
await page.goto(BASE, { waitUntil: "networkidle" });
await dismissNotices(page);
await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await page.locator(".book-row").first().click();
await page.getByRole("button", { name: "5問" }).click();
await page.getByRole("button", { name: "5問をはじめる" }).click();
for (let i = 0; i < 40; i++) {
  if (await page.locator(".score-hero").count()) break;
  if (await page.getByRole("button", { name: /結果を見る/ }).count()) {
    await page.getByRole("button", { name: /結果を見る/ }).click();
    await page.waitForTimeout(200);
    continue;
  }
  if (await page.locator(".verdict").count()) {
    await page.getByRole("button", { name: /次へ/ }).click();
    await page.waitForTimeout(120);
    continue;
  }
  if (await page.locator(".choice").count()) {
    await page.locator(".choice").first().click();
    await page.waitForSelector(".verdict");
    continue;
  }
  await page.waitForTimeout(200);
}
if (!(await page.locator(".score-hero").count())) {
  page.once("dialog", (d) => void d.accept());
  await page.locator(".quiz-close").click();
}
await page.waitForSelector(".book-subject-card");
await page.waitForTimeout(500);
check("guest 401 does not look offline", !(await page.locator("body").innerText()).includes("オフラインです"));
check("footer stays online", (await page.locator(".footer-status").innerText()).includes("オンライン"));

// 回線を切ったときだけオフライン表示
await ctx.setOffline(true);
await page.waitForTimeout(700);
check("offline banner appears when offline", (await page.locator("body").innerText()).includes("オフラインです"), JSON.stringify({ path: path(), online: await page.evaluate(() => navigator.onLine), tiles: await page.locator(".book-subject-card").count() }));
await ctx.setOffline(false);
await page.waitForTimeout(900);
check("offline banner clears when online", !(await page.locator("body").innerText()).includes("オフラインです"));

check("no JS errors", errors.length === 0, errors.slice(0, 2).join(" / "));
await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
