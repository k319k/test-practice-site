// P2/P3 の画面まわり（F5 期限の新規枠・F8 キーボード操作・F9 タイマー学習）の通し確認。
// 使い方: 開発サーバーを起動して BASE=http://localhost:5180 node tests/p2p3.mjs
// ゲスト（端末内の記録のみ）で動くため、サーバーのデータには触れない。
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
await page.clock.install();
await page.goto(BASE, { waitUntil: "networkidle" });
await dismissNotices(page);

// ── F5: 期限を入れると、その日の新規枠と残り日数が出る ──
await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await page.locator(".book-row").first().click();
await page.waitForSelector("#exam-deadline");
const deadline = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
await page.locator("#exam-deadline").fill(deadline);
await page.waitForTimeout(200);
const setupText = await page.locator(".setup-main").innerText();
check("期限を入れると本日の新規枠が出る", /本日の新規枠: \d+問/.test(setupText), setupText.slice(0, 300));

await page.getByRole("button", { name: "5問" }).click();
await page.getByRole("button", { name: /5問をはじめる/ }).click();
await page.waitForSelector(".prompt");

// ── F8: 1〜6キー・Enterで解答して次へ進める ──
if (await page.locator(".choice").count()) {
  await page.keyboard.press("1");
  await page.waitForSelector(".verdict");
  check("選択肢は1キーで解答できる", await page.locator(".verdict").isVisible());
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  check("Enterで次の問題へ進む", (await page.locator(".verdict").count()) === 0);
} else if (await page.locator(".typed-input").count()) {
  await page.locator(".typed-input").fill("x");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".verdict");
  check("入力式はEnterで解答できる", await page.locator(".verdict").isVisible());
} else {
  await page.keyboard.press("Enter");
  await page.waitForSelector(".answer-reveal");
  check("書き取りはEnterで正解を見られる", await page.locator(".answer-reveal").isVisible());
  await page.keyboard.press("1");
  await page.waitForSelector(".verdict");
  check("書き取りは1キーで自己採点できる", await page.locator(".verdict").isVisible());
}
page.once("dialog", (d) => void d.accept());
await page.locator(".quiz-close").click();
await page.waitForTimeout(600);

// ── F9: タイマー学習。時間になったら解答中の問題のあとに休憩へ入り、飛ばせる ──
// 待ち時間を抑えるため、端末内の設定だけ学習・休憩を1分にする
await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
  const t = { workMin: 1, breakMin: 1, longBreakMin: 2 };
  raw.settings = { ...(raw.settings ?? {}), timerBySubject: { kanji: t, english: t, math: t, my: t } };
  localStorage.setItem("tps:v1", JSON.stringify(raw));
});
await page.reload({ waitUntil: "networkidle" });
await dismissNotices(page);
await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await page.locator(".book-row").first().click();
await page.waitForSelector(".setup-main");
await page.getByRole("button", { name: "タイマー学習" }).click();
await page.getByRole("button", { name: "タイマー学習をはじめる" }).click();
await page.waitForSelector(".prompt");
const timerText = await page.getByLabel("タイマー学習の残り時間").innerText();
check("タイマーの残り時間が出る", timerText.includes("01:00"), timerText);

if (await page.locator(".choice").count()) {
  await page.locator(".choice").first().click();
} else if (await page.locator(".typed-input").count()) {
  await page.locator(".typed-input").fill("x");
  await page.getByRole("button", { name: "答える" }).click();
} else {
  await page.getByRole("button", { name: "正解を見る" }).click();
  await page.getByRole("button", { name: /○ 書けた/ }).first().click();
}
await page.waitForSelector(".verdict");
await page.clock.fastForward(65_000);
await page.waitForTimeout(300);
const nextButton = page.getByRole("button", { name: /^(次へ|結果を見る)$/ });
await nextButton.click();
await page.waitForTimeout(300);
check("時間になったら解答後に休憩画面へ移る", (await page.locator("body").innerText()).includes("休憩中は出題を止めています"));
await page.getByRole("button", { name: "休憩を飛ばす" }).click();
await page.waitForTimeout(200);
check("休憩を飛ばすと出題に戻る", (await page.locator(".prompt").count()) === 1);
check("JSエラーなし", errors.length === 0, errors.join("; "));

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
