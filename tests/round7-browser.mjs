// 第84回: 設定「キーボードで読み上げ」の説明どおり、判定後の Space は読み上げだけで
// 次の問題へ進まず、Enter で次へ進むこと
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

async function startWithKeyboardSpeak(enabled) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  await page.addInitScript((on) => {
    window.__speakLog = [];
    window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        cancel: () => window.__speakLog.push("cancel"),
        speak: (u) => window.__speakLog.push("speak:" + u.text),
        getVoices: () => [],
      },
    });
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    raw.settings = { ...(raw.settings ?? {}), keyboardSpeak: on, sound: false };
    localStorage.setItem("tps:v1", JSON.stringify(raw));
  }, enabled);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await dismissNotices(page);
  await page.locator(".book-subject-card", { hasText: "英単語" }).first().click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-page");
  await page.getByRole("button", { name: "5問", exact: true }).click();
  await page.getByRole("button", { name: "選択式", exact: true }).click();
  await page.locator("button", { hasText: /をはじめる/ }).last().click();
  await page.waitForSelector(".prompt");
  // 連打扱い（1.2秒未満）にならないよう待ってから答える
  await page.waitForTimeout(1400);
  await page.keyboard.press("1");
  await page.waitForSelector(".verdict");
  return { ctx, page };
}

{
  const { ctx, page } = await startWithKeyboardSpeak(true);
  const countBefore = (await page.locator(".quiz-count").innerText()).trim();
  const promptBefore = await page.locator(".prompt").innerText();
  await page.evaluate(() => { window.__speakLog = []; });
  await page.keyboard.press("Space");
  await page.waitForTimeout(400);
  const log = await page.evaluate(() => window.__speakLog.slice());
  const countAfter = (await page.locator(".quiz-count").innerText()).trim();
  const promptAfter = await page.locator(".prompt").innerText();
  const verdictVisible = await page.locator(".verdict").isVisible();
  check(
    "Space は読み上げだけ行い、判定画面のまま",
    verdictVisible && promptAfter === promptBefore && countAfter === countBefore,
    JSON.stringify({ countBefore, countAfter, promptBefore, promptAfter, verdictVisible }),
  );
  check(
    "Space で答えの読み上げが実行される",
    log.some((l) => l.startsWith("speak:")),
    JSON.stringify(log),
  );
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  const promptNext = await page.locator(".prompt").innerText();
  check("Enter で次の問題へ進む", promptNext !== promptBefore && (await page.locator(".verdict").count()) === 0, JSON.stringify({ promptBefore, promptNext }));
  await ctx.close();
}

{
  // 設定がオフのときは、これまでどおり Space でも次へ進める
  const { ctx, page } = await startWithKeyboardSpeak(false);
  const promptBefore = await page.locator(".prompt").innerText();
  await page.keyboard.press("Space");
  await page.waitForTimeout(300);
  const promptAfter = await page.locator(".prompt").innerText();
  check("設定オフの Space はこれまでどおり次へ進む", promptAfter !== promptBefore && (await page.locator(".verdict").count()) === 0, JSON.stringify({ promptBefore, promptAfter }));
  await ctx.close();
}

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);
