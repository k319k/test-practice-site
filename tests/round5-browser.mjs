// 第81回: 出題画面の音声（読み上げ・マイク入力）が、解答後や画面移動後に止まること
import { chromium } from "playwright";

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

async function newCtx() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  await ctx.addInitScript(() => {
    window.__recLog = [];
    window.__speechLog = [];
    const FakeRec = class {
      start() { window.__recLog.push("start"); }
      stop() { window.__recLog.push("stop"); }
      abort() { window.__recLog.push("abort"); }
    };
    for (const k of ["SpeechRecognition", "webkitSpeechRecognition"]) {
      try { Object.defineProperty(window, k, { configurable: true, writable: true, value: FakeRec }); } catch { /* ignore */ }
    }
    window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
    try {
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        value: {
          cancel: () => window.__speechLog.push("cancel"),
          speak: () => window.__speechLog.push("speak"),
          getVoices: () => [],
        },
      });
    } catch { /* ignore */ }
  });
  return ctx;
}

async function dismiss(page) {
  if (await page.locator(".notice-popup .btn").count()) {
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
}

async function createTypedTest(page) {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await dismiss(page);
  await page.goto(BASE + "/my", { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await dismiss(page);
  await page.locator("#my-new").click();
  await page.locator("#my-title").fill("音テスト");
  await page.locator("#my-text").fill("Q1,A1\nQ2,A2");
  await page.locator("#my-save").click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "出題" }).first().click();
  await page.waitForSelector(".setup-main");
  await page.getByRole("button", { name: /はじめる/ }).click();
  await page.waitForSelector(".prompt");
}

async function enableDictation(page) {
  await page.locator(".quiz-settings").click();
  await page.waitForSelector(".sheet-panel");
  await page.locator('button[role="switch"][aria-label="聞き取り練習モード"]').click();
  await page.locator('.sheet-panel button[aria-label="閉じる"]').click();
  await page.waitForSelector(".sheet-panel", { state: "detached" }).catch(() => {});
}

async function enableAutoSpeak(page) {
  await page.locator(".quiz-settings").click();
  await page.waitForSelector(".sheet-panel");
  await page.getByRole("tab", { name: "画面・音声" }).click();
  await page.locator('button[role="switch"][aria-label="自動音声読み上げ"]').click();
  await page.locator('.sheet-panel button[aria-label="閉じる"]').click();
  await page.waitForSelector(".sheet-panel", { state: "detached" }).catch(() => {});
}

// ── 1: マイク入力中に解答すると認識が止まる ──
{
  const ctx = await newCtx();
  const page = await ctx.newPage();
  await createTypedTest(page);
  await enableDictation(page);
  await page.evaluate(() => { window.__recLog.length = 0; });
  await page.locator(".typed-input").fill("x");
  await page.locator('button[aria-label="マイクで答える"]').click();
  await page.waitForTimeout(100);
  const started = await page.evaluate(() => window.__recLog.includes("start"));
  await page.getByRole("button", { name: "答える" }).click();
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => [...window.__recLog]);
  check("マイク入力が開始される", started);
  check("解答するとマイク入力が止まる", !started || after.includes("stop"), JSON.stringify(after));
  await ctx.close();
}

// ── 2: マイク入力中にホームへ戻ると認識が止まる ──
{
  const ctx = await newCtx();
  const page = await ctx.newPage();
  await createTypedTest(page);
  await enableDictation(page);
  await page.evaluate(() => { window.__recLog.length = 0; });
  await page.locator('button[aria-label="マイクで答える"]').click();
  await page.waitForTimeout(100);
  page.once("dialog", (d) => void d.accept());
  await page.locator('button[aria-label="ホームへ戻る"]').click();
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => [...window.__recLog]);
  check("出題画面を離れるとマイク入力が止まる", after.includes("start") && after.includes("stop"), JSON.stringify(after));
  await ctx.close();
}

// ── 3: 読み上げ中にホームへ戻ると読み上げが止まる ──
{
  const ctx = await newCtx();
  const page = await ctx.newPage();
  await createTypedTest(page);
  await enableAutoSpeak(page);
  await page.evaluate(() => { window.__speechLog.length = 0; });
  await page.locator(".typed-input").fill("x");
  await page.getByRole("button", { name: "答える" }).click();
  await page.waitForTimeout(200);
  const before = await page.evaluate(() => [...window.__speechLog]);
  page.once("dialog", (d) => void d.accept());
  await page.locator('button[aria-label="ホームへ戻る"]').click();
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => [...window.__speechLog]);
  check("答えが出ると自動読み上げが走る", before.includes("speak"), JSON.stringify(before));
  check("出題画面を離れると読み上げが止まる", after.lastIndexOf("cancel") > after.indexOf("speak"), JSON.stringify(after));
  await ctx.close();
}

// ── 4: 次の問題へ進むと前の読み上げが止まる ──
{
  const ctx = await newCtx();
  const page = await ctx.newPage();
  await createTypedTest(page);
  await enableAutoSpeak(page);
  await page.evaluate(() => { window.__speechLog.length = 0; });
  await page.locator(".typed-input").fill("x");
  await page.getByRole("button", { name: "答える" }).click();
  await page.waitForTimeout(200);
  const before = await page.evaluate(() => [...window.__speechLog]);
  await page.getByRole("button", { name: "次へ" }).click();
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => [...window.__speechLog]);
  check("次の問題へ進むと前の読み上げが止まる",
    before.includes("speak") && after.lastIndexOf("cancel") > after.indexOf("speak"),
    JSON.stringify(after));
  await ctx.close();
}

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);
