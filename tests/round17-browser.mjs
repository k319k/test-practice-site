// 第94回: 選択肢の大きさ設定（極小〜特大）が選択式のボタンに反映される回帰テスト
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
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ja-JP" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

const measure = () =>
  page.evaluate(() => {
    const el = document.querySelector(".choices .choice");
    const key = el?.querySelector(".key");
    if (!el) return null;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const ks = key ? getComputedStyle(key) : null;
    return { font: parseFloat(cs.fontSize), height: r.height, minHeight: parseFloat(cs.minHeight), key: key ? parseFloat(ks.width) : 0 };
  });
const setSize = async (label) => {
  await page.locator('button.quiz-settings').click();
  await page.getByRole("tab", { name: "画面・音声" }).click();
  const group = page.getByRole("group", { name: "選択肢の大きさ" });
  await group.getByRole("button", { name: label, exact: true }).click();
  await page.locator('.sheet-panel button[aria-label="閉じる"]').click();
  await page.waitForTimeout(250);
};

try {
  await page.goto(BASE + "/");
  try {
    await page.waitForSelector(".notice-popup .btn", { timeout: 3000 });
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  } catch {
    /* お知らせが無いとき */
  }
  await page.locator(".book-subject-card", { hasText: "英単語" }).click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-page");
  await page.getByRole("button", { name: "5問", exact: true }).click();
  await page.getByRole("button", { name: "選択式", exact: true }).click();
  await page.locator("button", { hasText: /をはじめる/ }).last().click();
  await page.waitForSelector(".choices .choice");

  const mid = await measure();
  check("設定項目「選択肢の大きさ」がある", (await page.locator('button.quiz-settings').count()) === 1);
  await setSize("特大");
  const big = await measure();
  await setSize("極小");
  const small = await measure();
  await setSize("中");
  const back = await measure();

  check("特大で選択肢の文字と高さが大きくなる", big.font > mid.font && big.height > mid.height, JSON.stringify({ mid, big }));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("特大でも横に溢れない", overflow <= 0, String(overflow));
  check("極小で選択肢の文字と高さが小さくなる", small.font < mid.font && small.height < mid.height, JSON.stringify({ mid, small }));
  check("極小でも高さ44px以上を保つ", small.height >= 44 && small.minHeight >= 44, JSON.stringify(small));
  check("「中」に戻すと既定の大きさに戻る", Math.abs(back.font - mid.font) < 0.1 && Math.abs(back.height - mid.height) < 0.5, JSON.stringify({ mid, back }));

  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("tps:v1") || "{}")?.settings?.cSize);
  check("選択肢の大きさが端末に保存される", stored === 2, String(stored));
  check("画面エラーなし", errors.length === 0, JSON.stringify(errors));
} finally {
  await browser.close();
}

console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
