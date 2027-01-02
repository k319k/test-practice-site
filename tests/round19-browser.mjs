// 第96回: スマホ・タブレットのレイアウト回帰テスト
// - タブレットで「はじめる」が下タブに隠れず押せる
// - タブレットのホームが600pxに寄らず幅を使う／教材一覧が2列
// - スマホの1画面目に教科タイルが出る
// - 7個の下タブのラベルが切れない（教員）
// - 320px幅で横に溢れない
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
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

const dir = path.resolve(".void/v3/d1/miniflare-D1DatabaseObject");
const dbFile = fs.readdirSync(dir).find((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
const db = new DatabaseSync(path.join(dir, dbFile));
db.prepare("DELETE FROM rate_limits").run();

const browser = await chromium.launch();

async function login(page, email) {
  await page.goto(BASE + "/login");
  await page.waitForSelector('input[type="email"]');
  await page.locator('input[type="email"]').first().fill(email);
  const cp = page.waitForResponse((r) => r.url().includes("/api/auth/email/start") && r.request().method() === "POST");
  await page.locator("#send-code").click();
  const code = (await (await cp).json()).data?.devCode;
  await page.waitForSelector(".code-input");
  await page.locator(".code-input").fill(code);
  await page.locator("#login-submit").click();
  await page.waitForTimeout(1000);
  try {
    await page.waitForSelector("#consent", { timeout: 1200 });
    await page.locator("#consent-terms").click();
    const no = page.locator('button.radio-card[data-value="no"]');
    if (await no.count()) await no.click();
    await page.locator("#consent-accept").click();
  } catch { /* 同意済み */ }
  await page.waitForTimeout(300);
  const pop = page.locator(".notice-popup .btn");
  if (await pop.count()) { await pop.click(); await page.waitForTimeout(250); }
}

try {
  // ── タブレット 768×1024 ──
  {
    const ctx = await browser.newContext({ viewport: { width: 768, height: 1024 }, locale: "ja-JP" });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await login(page, "demo.student@example.com");
    await page.goto(BASE + "/");
    await page.waitForSelector(".subject-tile");
    await page.waitForTimeout(500);
    const home = await page.evaluate(() => {
      const top = document.querySelector(".home-top");
      const main = document.querySelector("main");
      return { topW: top.getBoundingClientRect().width, mainW: main.getBoundingClientRect().width };
    });
    check("タブレットのホームが600pxに固定されず幅を使う", home.topW > 650 && home.topW >= home.mainW - 80, JSON.stringify(home));

    await page.locator(".subject-tile", { hasText: "英単語" }).click();
    await page.waitForSelector(".setup-page");
    await page.waitForTimeout(300);
    const geo = await page.evaluate(() => {
      const foot = document.querySelector(".setup-foot-inline")?.getBoundingClientRect();
      const tab = document.querySelector(".tabbar")?.getBoundingClientRect();
      return { footBottom: foot?.bottom ?? 0, tabTop: tab?.top ?? 0 };
    });
    check("タブレットで「はじめる」が下タブの上に収まる", geo.footBottom <= geo.tabTop + 0.5, JSON.stringify(geo));
    await page.getByRole("button", { name: "5問", exact: true }).click();
    await page.getByRole("button", { name: "選択式", exact: true }).click();
    // 通常クリックで開始できる（下タブに遮られない）
    await page.locator("button", { hasText: /をはじめる/ }).last().click({ timeout: 4000 });
    await page.waitForSelector(".choices .choice", { timeout: 5000 });
    check("タブレットで通常タップで学習を開始できる", true);

    await page.goto(BASE + "/books");
    await page.waitForSelector(".books-page");
    await page.waitForTimeout(400);
    const cols = await page.evaluate(() => getComputedStyle(document.querySelector(".books-list")).gridTemplateColumns.split(" ").length);
    check("タブレットの教材一覧は2列", cols === 2, String(cols));
    check("タブレットで画面エラーなし", errors.length === 0, JSON.stringify(errors));
    await ctx.close();
  }

  // ── スマホ 390×844 ──
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ja-JP" });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await login(page, "demo.student@example.com");
    await page.goto(BASE + "/");
    await page.waitForSelector(".subject-tile");
    await page.waitForTimeout(500);
    const first = await page.evaluate(() => {
      const tile = document.querySelector(".subject-tile")?.getBoundingClientRect();
      const tab = document.querySelector(".tabbar")?.getBoundingClientRect();
      return { tileBottom: tile?.bottom ?? 9999, tabTop: tab?.top ?? 0, scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth };
    });
    check("スマホの1画面目に教科タイルが見える", first.tileBottom <= first.tabTop, JSON.stringify(first));
    check("スマホで横に溢れない", first.scrollW <= first.innerW, JSON.stringify(first));

    // 最下部までスクロールしたとき、最後の内容が固定の開始バーに隠れない
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
    const bottomGap = await page.evaluate(() => {
      const sections = [...document.querySelectorAll(".home-page > section, .home-page > .home-top")];
      const last = sections[sections.length - 1]?.getBoundingClientRect();
      const bar = document.querySelector(".home-page .resume")?.getBoundingClientRect();
      return { lastBottom: last?.bottom ?? 0, barTop: bar?.top ?? 0 };
    });
    check("スマホで最下部の内容が開始バーに隠れない", bottomGap.lastBottom <= bottomGap.barTop + 1, JSON.stringify(bottomGap));
    check("スマホで画面エラーなし", errors.length === 0, JSON.stringify(errors));
    await ctx.close();
  }

  // ── スマホ 320×640（最小幅）──
  {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, locale: "ja-JP" });
    const page = await ctx.newPage();
    await login(page, "demo.student@example.com");
    await page.goto(BASE + "/");
    await page.waitForSelector(".subject-tile");
    await page.waitForTimeout(400);
    const m = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth, iw: window.innerWidth,
      clipped: [...document.querySelectorAll(".tab span")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
    }));
    check("320px幅で横に溢れない", m.sw <= m.iw, JSON.stringify(m));
    check("320px幅で下タブのラベルが切れない", m.clipped.length === 0, JSON.stringify(m.clipped));
    await ctx.close();
  }

  // ── 教員（下タブ7個）390×844 ──
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ja-JP" });
    const page = await ctx.newPage();
    await login(page, "demo.teacher@example.com");
    await page.goto(BASE + "/teacher");
    await page.waitForTimeout(700);
    const m = await page.evaluate(() => ({
      tabs: document.querySelectorAll(".tabbar .tab").length,
      clipped: [...document.querySelectorAll(".tab span")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
      sw: document.documentElement.scrollWidth, iw: window.innerWidth,
    }));
    check("教員の下タブは7個出る", m.tabs === 7, JSON.stringify(m));
    check("教員の下タブのラベルが切れない", m.clipped.length === 0, JSON.stringify(m.clipped));
    check("教員画面が横に溢れない", m.sw <= m.iw, JSON.stringify(m));
    await ctx.close();
  }
} finally {
  await browser.close();
  db.prepare("DELETE FROM rate_limits").run();
}

console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
