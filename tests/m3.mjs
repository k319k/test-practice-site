// 自作テストの共有（M3 / 設計書 6.5）の画面テスト。
// 使い方: npm run dev を起動し、BASE=http://localhost:5180 CHROME=<chromeのパス> node tests/m3.mjs
import { chromium } from "playwright";
import { dismissNotices } from "./helpers.mjs";
import { execSync } from "node:child_process";

const resetLimits = () => { try { execSync('npx void db execute "delete from rate_limits"', { stdio: "ignore" }); } catch { /* 本番相手では実行しない */ } };
const BASE = process.env.BASE ?? "http://localhost:5180";
const shots = process.env.SHOTS ?? "/tmp/shots";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];
async function newPage(vp = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport: vp, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/40[014]|409/.test(m.text())) errors.push("console: " + m.text()); });
  return page;
}
async function acceptConsent(page) {
  if (await page.locator("#consent").count()) {
    await page.locator("#consent-terms").click();
    if (await page.locator('button.radio-card[data-value="no"]').count()) await page.locator('button.radio-card[data-value="no"]').click();
    await page.locator("#consent-accept").click();
    await page.waitForSelector("#consent", { state: "detached" });
  }
}
async function login(page, email) {
  await page.goto(BASE + "/login");
  await page.waitForSelector('input[type="email"]');
  await page.locator('input[type="email"]').first().fill(email);
  const p = page.waitForResponse((r) => r.url().includes("/api/auth/email/start"));
  await page.locator("#send-code").click();
  const code = (await (await p).json()).data.devCode;
  await page.locator(".code-input").fill(code);
  await page.locator("#login-submit").click();
  await page.waitForTimeout(1200);
  await acceptConsent(page);
  await dismissNotices(page);
}
resetLimits();

// ── ゲスト：端末内だけ。共有テストは見えない ──
const guest = await newPage();
await guest.goto(BASE + "/my");
  await dismissNotices(guest);
await guest.waitForSelector(".page-narrow h1");
check("ゲストには端末内保存と案内が出る", /この端末にだけ保存/.test(await guest.locator(".lede").innerText()));
await guest.locator("#my-new").click();
check("ゲストには公開範囲の選択肢がない", (await guest.locator("#my-scope-class").count()) === 0 && (await guest.locator("#my-scope-self").count()) === 0);
await guest.locator("#my-title").fill("ゲストの小テスト");
await guest.locator("#my-text").fill("問題,答え\n1+1,2\n2+2,4");
await guest.locator('.emoji-btn[title="📚"]').click();
await guest.locator("#my-save").click();
await guest.waitForTimeout(400);
const guestRow = guest.locator(".mastery-row", { hasText: "ゲストの小テスト" });
check("ゲストの自作テストは端末内のみ表示", (await guestRow.count()) === 1 && /端末内のみ/.test(await guestRow.innerText()));
await guest.reload();
  await dismissNotices(guest);
await guest.waitForSelector(".mastery-row");
check("ゲストの自作テストは再読み込み後も残る", (await guest.locator(".mastery-row", { hasText: "ゲストの小テスト" }).count()) === 1);
check("ゲストは共有テストAPIを呼べない", (await guest.evaluate(() => fetch("/api/my-tests").then((r) => r.status))) === 401);

// ── 生徒A（3-1）：クラスに共有 ──
const a = await newPage();
await login(a, "demo.student@example.com");
await a.goto(BASE + "/my");
  await dismissNotices(a);
await a.waitForSelector("#my-new");
await a.locator("#my-new").click();
await a.locator("#my-title").fill("クラス共有MI");
await a.locator("#my-text").fill("問題,答え\napple,りんご\nbook,本\ncat,ねこ\ndog,いぬ\nfish,さかな");
await a.locator('.emoji-btn[title="📖"]').click();
await a.locator("#my-scope-class").check();
await a.locator("#my-save").click();
await a.waitForTimeout(600);
const aRow = a.locator(".mastery-row", { hasText: "クラス共有MI" });
check("作成したテストに公開範囲と作成者ニックネームが出る", (await aRow.count()) === 1 && /クラスに公開/.test(await aRow.innerText()) && /作成: ニックネーム1/.test(await aRow.innerText()), await aRow.count() ? await aRow.innerText() : "no row");
check("作成者欄に本名は出ない", !(await aRow.innerText()).includes("デモ生徒"));
await a.screenshot({ path: `${shots}/m3-01-owner.png`, fullPage: true });

// ── 生徒B（同じ3-1）：共有テストが見えて出題できる ──
const b = await newPage();
await login(b, "demo.student2@example.com");
await b.goto(BASE + "/my");
  await dismissNotices(b);
await b.waitForSelector(".page-narrow h1");
await b.waitForTimeout(600);
const bShared = b.locator(".mastery-row", { hasText: "クラス共有MI" });
check("同じクラスの生徒に共有テストが届く", (await bShared.count()) === 1 && /クラス共有/.test(await bShared.innerText()) && /作成: ニックネーム1/.test(await bShared.innerText()), await bShared.count() ? await bShared.innerText() : "no row");
check("共有テストには編集・削除ボタンがない", (await bShared.getByRole("button", { name: "編集" }).count()) === 0 && (await bShared.getByRole("button", { name: "削除" }).count()) === 0);
await b.screenshot({ path: `${shots}/m3-02-shared.png`, fullPage: true });
await bShared.getByRole("button", { name: "出題" }).click();
await b.waitForSelector(".setup-page");
await b.getByRole("button", { name: "5問", exact: true }).click();
await b.getByRole("button", { name: "5問をはじめる" }).click();
await b.waitForSelector(".prompt");
check("5問の自作テストは4択で出題される（6問未満。6.5）", (await b.locator(".choice").count()) === 4, `choices=${await b.locator(".choice").count()}`);
const qBefore = await b.evaluate(() => JSON.parse(localStorage.getItem("tps:v1") ?? "{}").queue?.length ?? -1);
await b.waitForTimeout(1300);
await b.locator(".choice").first().click();
await b.waitForSelector(".verdict");
const qAfter = await b.evaluate(() => JSON.parse(localStorage.getItem("tps:v1") ?? "{}").queue?.length ?? -1);
check("共有テストの解答もサーバへ送信しない", qBefore >= 0 && qAfter === qBefore, `${qBefore}→${qAfter}`);

// ── 別クラス（3-2）：クラス共有は届かない ──
const o = await newPage();
await login(o, "demo.other@example.com");
await o.goto(BASE + "/my");
  await dismissNotices(o);
await o.waitForSelector(".page-narrow h1");
await o.waitForTimeout(500);
check("別クラスの生徒にはクラス共有が届かない", (await o.locator(".mastery-row", { hasText: "クラス共有MI" }).count()) === 0);

// ── ゲストには共有テストが見えない ──
await guest.reload();
  await dismissNotices(guest);
await guest.waitForSelector(".page-narrow h1");
check("ゲストの画面に共有テストは出ない", !(await guest.locator("body").innerText()).includes("クラス共有MI"));

// ── 公開範囲を「自分のみ」に戻すと共有先から消える ──
await a.locator(".mastery-row", { hasText: "クラス共有MI" }).getByRole("button", { name: "編集" }).click();
await a.locator("#my-scope-self").check();
await a.locator("#my-save").click();
await a.waitForTimeout(500);
check("自分のテストは自分のみに戻せる", /自分のみ/.test(await a.locator(".mastery-row", { hasText: "クラス共有MI" }).innerText()));
await b.goto(BASE + "/my");
  await dismissNotices(b);
await b.waitForSelector(".page-narrow h1");
await b.waitForTimeout(500);
check("共有をやめると同じクラスの生徒から消える", (await b.locator(".mastery-row", { hasText: "クラス共有MI" }).count()) === 0);

check("画面のJSエラーなし", errors.length === 0, errors.join("\n"));
await browser.close();
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
