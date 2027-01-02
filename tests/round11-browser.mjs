// 第88回: 音声入力（マイク）のエラーが原因に関係なく「聞き取れませんでした」と出ていたのを原因別の案内にする回帰テスト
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
await ctx.addInitScript(() => {
  window.__micError = "not-allowed";
  window.__micStarts = 0;
  class FakeRecognition {
    constructor() {
      this.lang = "";
      this.continuous = false;
      this.interimResults = false;
      this.onresult = null;
      this.onerror = null;
      this.onend = null;
    }
    start() {
      window.__micStarts += 1;
      const err = window.__micError;
      setTimeout(() => {
        this.onerror?.({ error: err });
        this.onend?.();
      }, 10);
    }
    stop() {}
  }
  window.webkitSpeechRecognition = FakeRecognition;
  window.SpeechRecognition = undefined;
});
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

// 自作テスト（入力式）を作って出題する
await page.goto(BASE + "/my", { waitUntil: "networkidle" });
await page.waitForTimeout(400);
await page.locator("#my-new").click();
await page.locator("#my-title").fill("マイク案内テスト");
await page.locator("#my-text").fill("Q1,A1\nQ2,A2");
await page.locator("#my-save").click();
await page.waitForTimeout(400);
await page.getByRole("button", { name: "出題" }).first().click();
await page.waitForSelector(".setup-main");
await page.getByRole("button", { name: /をはじめる/ }).last().click();
await page.waitForSelector(".prompt");

// 設定で「聞き取り練習モード」をオンにする
await page.locator(".quiz-settings").click();
await page.waitForSelector(".sheet-panel");
const dictSwitch = page.locator('button[role="switch"][aria-label="聞き取り練習モード"]');
if ((await dictSwitch.getAttribute("aria-checked")) !== "true") await dictSwitch.click();
await page.locator('.sheet-panel button[aria-label="閉じる"]').click();
await page.waitForSelector(".sheet-panel", { state: "detached" }).catch(() => {});
await page.waitForTimeout(300);
const mic = page.locator(".mic-btn");
check("聞き取り練習モードでマイクボタンが出る", (await mic.count()) === 1);

async function triggerMicError(code) {
  await page.evaluate((c) => { window.__micError = c; }, code);
  await mic.click();
  await page.waitForTimeout(150);
  return (await page.locator(".mic-note").innerText().catch(() => "")).trim();
}

const denied = await triggerMicError("not-allowed");
check("マイクが拒否されたら許可の案内を出す", denied.includes("マイクが許可されていません"), denied);
const noSpeech = await triggerMicError("no-speech");
check("無音（no-speech）は聞き取りのやり直しを案内する", noSpeech.includes("聞き取れませんでした"), noSpeech);
const noMic = await triggerMicError("audio-capture");
check("マイクが見つからないときは接続を案内する", noMic.includes("マイクが見つかりません"), noMic);
const network = await triggerMicError("network");
check("通信エラーは通信状態の確認を案内する", network.includes("通信状態"), network);
check("マイクはエラー後に再試行できる", (await mic.getAttribute("aria-pressed")) === "false" && (await page.evaluate(() => window.__micStarts)) === 4, String(await page.evaluate(() => window.__micStarts)));
check("画面エラーなし", errors.length === 0, JSON.stringify(errors));

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
