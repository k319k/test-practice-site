import { chromium } from "playwright";
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:5180";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log(`PASS ${name}`);
  else { failures++; console.log(`FAIL ${name} ${extra}`); }
};
const browser = await chromium.launch();
const errors = [];

const settle = async (p) => {
  await p.waitForTimeout(300);
  if (await p.locator(".notice-popup .btn").count()) {
    await p.locator(".notice-popup .btn").click();
    await p.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
  if (await p.locator("#consent").count()) {
    await p.locator("#consent-terms").click();
    const no = p.locator('button.radio-card[data-value="no"]');
    if (await no.count()) await no.click();
    await p.locator("#consent-accept").click();
    await p.waitForSelector("#consent", { state: "detached" });
  }
};


async function loginDemo(page, email = "demo.student@example.com") {
  await page.locator(".topbar-login:visible, .sidenav-login:visible").first().click();
  await page.waitForSelector(".login-grid");
  await page.locator('input[type="email"]').first().fill(email);
  const codePromise = page.waitForResponse((r) => r.url().includes("/api/auth/email/start") && r.request().method() === "POST");
  await page.locator("#send-code").click();
  const devCode = (await (await codePromise).json()).data.devCode;
  if (!devCode) throw new Error("devCode が返りませんでした");
  await page.waitForSelector(".code-input");
  await page.locator(".code-input").fill(devCode);
  await page.locator("#login-submit").click();
  await page.waitForTimeout(1500);
  if (await page.locator("#consent").count()) {
    await page.locator("#consent-terms").click();
    const no = page.locator('button.radio-card[data-value="no"]');
    if (await no.count()) await no.click();
    await page.locator("#consent-accept").click();
    await page.waitForSelector("#consent", { state: "detached" });
  }
  await settle(page);
}

// ── 1: autoSpeak 先読み / StrictMode 二重 advance / canvas ガイド線 ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.addInitScript(() => {
    window.__spoken = [];
    class FakeUtterance { constructor(text) { this.text = text; } }
    window.SpeechSynthesisUtterance = FakeUtterance;
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        cancel() {},
        speak(u) { window.__spoken.push(u.text); },
        getVoices() { return []; },
      },
    });
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    raw.settings = { ...(raw.settings ?? {}), autoSpeak: true, showCanvas: true };
    raw.activeSession = null;
    localStorage.setItem("tps:v1", JSON.stringify(raw));
  });
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-main");
  await page.getByRole("button", { name: "5問" }).click();
  await page.getByRole("button", { name: "5問をはじめる" }).click();
  await page.waitForSelector(".prompt");
  await page.waitForTimeout(300);

  // canvas の中央画素が透明か（CSS のガイド線が透けて見えるか）
  const px = await page.evaluate(() => {
    const c = document.querySelector(".write-canvas");
    if (!c) return null;
    const ctx = c.getContext("2d");
    const d = ctx.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3], bg: getComputedStyle(c).backgroundImage };
  });
  check("手書きキャンバス中央が透明でガイド線が見える", px !== null && px.a === 0, JSON.stringify(px));

  // Q1 に答える（1.2秒待つ）
  await page.waitForTimeout(1300);
  await page.getByRole("button", { name: "正解を見る" }).click();
  await page.getByRole("button", { name: /○ 書けた/ }).first().click();
  await page.waitForSelector(".verdict");
  await page.waitForTimeout(300);
  const spoken1 = await page.evaluate(() => window.__spoken.length);
  check("判定後に答えが読み上げられる", spoken1 >= 1, `spoken=${spoken1}`);

  await page.evaluate(() => { window.__spoken = []; });
  await page.getByRole("button", { name: "次へ" }).click();
  await page.waitForTimeout(400);
  const count = (await page.locator(".quiz-count").innerText()).trim();
  check("次へで1問だけ進む（StrictModeで2問飛ばない）", count === "2/5", count);
  const spokenNext = await page.evaluate(() => window.__spoken.length);
  check("次の問題の答えを先読みしない", spokenNext === 0, `spoken=${spokenNext}`);
  await ctx.close();
}

// ── 2: ブラウザ戻るで出題中のセッションが保存される ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    raw.settings = { ...(raw.settings ?? {}), autoSpeak: false, typedEnabled: true };
    raw.activeSession = null;
    localStorage.setItem("tps:v1", JSON.stringify(raw));
  });
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-main");
  await page.getByRole("button", { name: "5問" }).click();
  await page.getByRole("button", { name: "5問をはじめる" }).click();
  await page.waitForSelector(".prompt");
  await page.waitForTimeout(1300);
  await page.getByRole("button", { name: "正解を見る" }).click();
  await page.getByRole("button", { name: /○ 書けた/ }).first().click();
  await page.waitForSelector(".verdict");
  await page.goBack();
  await page.waitForTimeout(500);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("tps:v1") ?? "{}").activeSession);
  check("ブラウザ戻るで学習中のセッションが保存される", !!saved && Array.isArray(saved.records) && saved.records.length === 1, JSON.stringify(saved ? { records: saved.records.length } : null));
  await ctx.close();
}

// ── 3: 壊れたバックアップで設定画面が落ちない ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("import-pageerror: " + e.message));
  await page.goto(BASE + "/devices", { waitUntil: "networkidle" });
  await settle(page);
  const bad = { settings: { timerBySubject: null, qSize: 99, scale: "x" }, stars: null, progress: null };
  const file = "/var/tmp/opencode/bad-backup.json";
  fs.writeFileSync(file, JSON.stringify(bad));
  page.once("dialog", (d) => void d.accept());
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.waitForTimeout(500);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("tps:v1") ?? "{}"));
  check("壊れたバックアップで timerBySubject がオブジェクトのまま", stored.settings && stored.settings.timerBySubject && typeof stored.settings.timerBySubject === "object" && !Array.isArray(stored.settings.timerBySubject), JSON.stringify(stored.settings?.timerBySubject));
  check("壊れたバックアップで stars/progress がオブジェクトのまま", stored.stars && typeof stored.stars === "object" && stored.progress && typeof stored.progress === "object");
  await page.locator(".settings-btn, .nav-settings, button:has-text('設定')").first().click().catch(() => {});
  await page.waitForTimeout(400);
  check("壊れたバックアップ読込後も設定画面が落ちない", !errors.some((e) => e.startsWith("import-pageerror")), errors.join(" | "));
  await ctx.close();
}

// ── 4: 連続トーストで前のタイマーが新しいトーストを消さない ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  await page.clock.install();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await settle(page);
  // ホームから記録→端末画面へ。エクスポートを2回押してトーストを連続表示
  await page.goto(BASE + "/devices", { waitUntil: "networkidle" });
  await settle(page);
  const btn = page.locator("button", { hasText: /バックアップを保存/ }).first();
  if (await btn.count()) {
    await btn.click();
    await page.clock.runFor(1000);
    await btn.click();
    await page.clock.runFor(2500);
    const visible = await page.locator(".toast, [role='status']").filter({ hasText: "バックアップを保存しました" }).count();
    check("連続トーストは2回目から3.2秒残る", visible > 0, `visible=${visible}`);
  } else {
    check("連続トーストは2回目から3.2秒残る", false, "export button not found");
  }
  await ctx.close();
}


// ── 5: 出題中の再読み込みでもセッションが残り、続きから再開できる ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    raw.settings = { ...(raw.settings ?? {}), autoSpeak: false, typedEnabled: true };
    raw.activeSession = null;
    localStorage.setItem("tps:v1", JSON.stringify(raw));
  });
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-main");
  await page.getByRole("button", { name: "5問" }).click();
  await page.getByRole("button", { name: "5問をはじめる" }).click();
  await page.waitForSelector(".prompt");
  await page.waitForTimeout(1300);
  await page.getByRole("button", { name: "正解を見る" }).click();
  await page.getByRole("button", { name: /○ 書けた/ }).first().click();
  await page.waitForSelector(".verdict");
  await page.getByRole("button", { name: "次へ" }).click();
  await page.waitForTimeout(200);
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  const resume = page.locator(".resume .home-start, .resume button", { hasText: "続きから始める" }).first();
  check("再読み込み後のホームに「続きから始める」が出る", (await resume.count()) > 0);
  if (await resume.count()) {
    await resume.click();
    await page.waitForSelector(".prompt");
    const count = (await page.locator(".quiz-count").innerText()).trim();
    check("再読み込み後も続き（2問目）から再開する", count === "2/5", count);
  }
  await ctx.close();
}

// ── 6: 出題中のログアウトでアカウント表示と学習中状態が消える ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto(BASE, { waitUntil: "networkidle" });
  await settle(page);
  await loginDemo(page);
  check("ログインできる", (await page.locator(".sidenav-user, .topbar-user").count()) >= 1);
  await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-main");
  await page.getByRole("button", { name: "5問" }).click();
  await page.getByRole("button", { name: "5問をはじめる" }).click();
  await page.waitForSelector(".prompt");
  await page.locator(".quiz-settings").click();
  await page.waitForTimeout(300);
  await page.locator("button.sheet-link.danger", { hasText: "ログアウト" }).click();
  await page.waitForTimeout(600);
  check("ログアウト後はホームに戻る", new URL(page.url()).pathname === "/" && (await page.locator(".home-start").count()) >= 1, page.url());
  check("ログアウト後はログイン導線が出る", (await page.locator(".topbar-login:visible, .sidenav-login:visible").count()) >= 1);
  // 履歴を /quiz に戻しても、前の学習中画面は出ない
  await page.evaluate(() => {
    history.pushState({ appRoute: "quiz" }, "", "/quiz");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await page.waitForTimeout(500);
  check("ログアウト後に /quiz へ戻っても出題画面は残らない", (await page.locator(".prompt").count()) === 0 && new URL(page.url()).pathname === "/", page.url());
  await ctx.close();
}

// ── 7: セッション切れ（sync 401）でアカウント表示・お知らせが消え、未送信は残る ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto(BASE, { waitUntil: "networkidle" });
  await settle(page);
  await loginDemo(page, "demo.student2@example.com");
  await page.route("**/api/sync", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "unauthorized", message: "ログインが必要です" } }) }));
  await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-main");
  await page.getByRole("button", { name: "5問" }).click();
  await page.getByRole("button", { name: "5問をはじめる" }).click();
  await page.waitForSelector(".prompt");
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(1300);
    await page.getByRole("button", { name: "正解を見る" }).click();
    await page.getByRole("button", { name: /○ 書けた/ }).first().click();
    await page.waitForSelector(".verdict");
    if (i < 4) {
      await page.getByRole("button", { name: "次へ" }).click();
      await page.waitForTimeout(150);
    }
  }
  await page.waitForTimeout(800);
  const state = await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    return { queue: (raw.queue ?? []).length };
  });
  check("401後は未送信の解答が端末に残る", state.queue > 0, JSON.stringify(state));
  check("401後はアカウント表示が消える", (await page.locator(".topbar-user:visible, .sidenav-user:visible").count()) === 0);
  await page.unroute("**/api/sync");
  await ctx.close();
}

console.log(errors.length ? "ERRORS:\n" + errors.join("\n") : "no page errors");
console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
await browser.close();
process.exit(failures === 0 ? 0 : 1);
