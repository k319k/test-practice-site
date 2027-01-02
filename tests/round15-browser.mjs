// 第92回: 仮登録フォームが学籍番号を尋ねることと、タッチで手書きキャンバスに書けることの回帰テスト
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
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: "ja-JP" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

await page.goto(BASE + "/login");
await page.waitForSelector('input[type="email"]');
await page.getByRole("button", { name: "仮登録へ進む" }).click();
const claimText = await page.locator(".login-dialog-content").innerText();
check("仮登録フォームは出席番号を尋ねる", /出席番号/.test(claimText) && !/^\s*番号\s*$/m.test(claimText), claimText.slice(0, 400));
check("学籍番号でも照合できると案内する", claimText.includes("学籍番号（例: 24041）でも照合"), claimText.slice(0, 400));
const ph = await page.locator('input[placeholder="例: 28"]').count();
check("出席番号の入力例が2桁", ph === 1, String(ph));

// ゲストで漢字の書き取りを開く
await page.getByRole("button", { name: /ログインせずに試す/ }).click();
await page.waitForTimeout(400);
const closeNotice = page.locator(".notice-popup .btn");
if (await closeNotice.count()) await closeNotice.click();
await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await page.locator(".book-row").first().click();
await page.waitForSelector(".setup-page");
await page.getByRole("button", { name: "5問", exact: true }).click();
await page.locator("button", { hasText: /をはじめる/ }).last().click();
await page.waitForSelector(".write-pad");
const info = await page.evaluate(() => {
  const c = document.querySelector(".write-canvas");
  const r = c.getBoundingClientRect();
  const cs = getComputedStyle(c);
  return { x: r.x, y: r.y, w: r.width, h: r.height, touchAction: cs.touchAction, userSelect: cs.userSelect, webkitUserSelect: cs.webkitUserSelect };
});
check("キャンバスはタッチ操作を無効化している", info.touchAction === "none", JSON.stringify(info));
check("キャンバスはテキスト選択を無効化している", info.userSelect === "none" && info.webkitUserSelect === "none", JSON.stringify(info));

const cdp = await ctx.newCDPSession(page);
const alpha = () => page.evaluate(() => {
  const c = document.querySelector(".write-canvas");
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
  return n;
});
const before = await alpha();
const { x, y, w, h } = info;
const sx = x + w * 0.3, sy = y + h * 0.2, ex = x + w * 0.7, ey = y + h * 0.8;
await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: sx, y: sy, id: 1 }] });
for (let i = 1; i <= 10; i++) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: sx + ((ex - sx) * i) / 10, y: sy + ((ey - sy) * i) / 10, id: 1 }] });
}
await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
await page.waitForTimeout(200);
const after = await alpha();
check("タッチ操作で線が描ける", before === 0 && after > 0, JSON.stringify({ before, after }));

// 長押しメニュー（contextmenu）をキャンバスで出さない
const prevented = await page.evaluate(() => {
  const c = document.querySelector(".write-canvas");
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  c.dispatchEvent(e);
  return e.defaultPrevented;
});
check("キャンバスの長押しメニューを抑止する", prevented === true, String(prevented));
check("画面エラーなし", errors.length === 0, JSON.stringify(errors));

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
