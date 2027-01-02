// 学習者向け画面（ランキング・記録・端末のバックアップ/復元・ログアウト）の画面テスト。
// ローカルのデモアカウントで動く。本番データには触れない。
// 使い方: npm run dev を起動して BASE=http://localhost:5180 node tests/user-pages.mjs
import { chromium } from "playwright";
import { dismissNotices } from "./helpers.mjs";
import { readFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:5180";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP", acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/40[014]|409/.test(m.text())) errors.push("console: " + m.text()); });

// ── ゲストのランキング: ログイン案内と切り替え ──
await page.goto(BASE + "/ranking", { waitUntil: "networkidle" });
  await dismissNotices(page);
await page.waitForSelector(".ranking-panel");
await page.waitForTimeout(500);
const guestRanking = await page.locator(".ranking-panel").innerText();
check("ゲストのランキングはログイン案内を出す", guestRanking.includes("ログインすると") || guestRanking.includes("ランキングに参加"), guestRanking.slice(0, 120));
await page.locator('[aria-labelledby="ranking-period-label"] button', { hasText: "月間" }).click();
check("ランキングの期間を月間に切り替えられる", (await page.locator('[aria-labelledby="ranking-period-label"] button', { hasText: "月間" }).getAttribute("aria-pressed")) === "true");
await page.locator('[aria-labelledby="ranking-kind-label"] button', { hasText: "個人" }).click();
check("ランキングの範囲を個人に切り替えられる", (await page.locator('[aria-labelledby="ranking-kind-label"] button', { hasText: "個人" }).getAttribute("aria-pressed")) === "true");

// ── ログイン（生徒） ──
await page.goto(BASE + "/login");
await page.waitForSelector('input[type="email"]');
await page.locator('input[type="email"]').first().fill("demo.student@example.com");
const p = page.waitForResponse((r) => r.url().includes("/api/auth/email/start"));
await page.locator("#send-code").click();
const code = (await (await p).json()).data.devCode;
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
if (await page.locator(".notice-popup .btn").count()) {
  await page.locator(".notice-popup .btn").click();
  await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
}
check("ログインするとサイドバーに利用者が出る", (await page.locator(".sidenav-user").count()) >= 1);

// ── ランキング（ログイン中） ──
await page.goto(BASE + "/ranking", { waitUntil: "networkidle" });
  await dismissNotices(page);
await page.waitForSelector(".ranking-panel");
await page.locator('[aria-labelledby="ranking-kind-label"] button', { hasText: "クラス対抗" }).click();
await page.waitForTimeout(1200);
const classPanel = await page.locator(".ranking-panel").innerText();
check("クラス対抗ランキングが表または空状態を表示する（エラーにしない）", !/読み込めませんでした/.test(classPanel), classPanel.slice(0, 160));
check("クラス対抗ランキングにクラス名が出る", /3-[12]/.test(classPanel) || classPanel.includes("まだクラスの集計"), classPanel.slice(0, 160));
await page.locator('[aria-labelledby="ranking-kind-label"] button', { hasText: "個人" }).click();
await page.waitForTimeout(1200);
const personalPanel = await page.locator(".ranking-panel").innerText();
check("個人ランキングもエラーにせず表示する", !/読み込めませんでした/.test(personalPanel), personalPanel.slice(0, 160));
await page.locator(".page-back").click();
await page.waitForTimeout(300);
check("ランキングの「ホームへ」で戻れる", new URL(page.url()).pathname === "/" && (await page.locator(".home-start").count()) === 1);

// ── 記録画面 ──
await page.goto(BASE + "/progress", { waitUntil: "networkidle" });
  await dismissNotices(page);
await page.waitForSelector(".bar-chart", { timeout: 8000 });
check("記録画面に学習量のグラフが出る", await page.locator(".bar-chart").isVisible());
const progressText = await page.locator("main").innerText();
check("記録画面に「苦手」の欄がある", progressText.includes("苦手"));
check("記録画面に解答数・定着・苦手の見出しがある", progressText.includes("直近14日の解答数") && progressText.includes("教材ごとの定着") && progressText.includes("苦手な問題"));

// ── 端末: バックアップの保存と読み込み ──
await page.goto(BASE + "/devices", { waitUntil: "networkidle" });
  await dismissNotices(page);
await page.waitForSelector("#dev-data-title");
// 星を1つ付けてから保存し、消して読み込む
await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
  raw.stars = { ...(raw.stars ?? {}), "backup-test:item1": true };
  localStorage.setItem("tps:v1", JSON.stringify(raw));
});
await page.reload({ waitUntil: "networkidle" });
  await dismissNotices(page);
await page.waitForSelector("#dev-data-title");
const [download] = await Promise.all([
  page.waitForEvent("download", { timeout: 10000 }),
  page.getByRole("button", { name: "バックアップを保存" }).click(),
]);
const backupPath = await download.path();
const backupName = download.suggestedFilename();
const backup = JSON.parse(readFileSync(backupPath, "utf8"));
check("バックアップが JSON ファイルとして保存される", (backupName.endsWith(".json") || backupName === "download") && backup.version >= 1, backupName);
check("バックアップに設定・要復習・進捗が入る", !!backup.settings && !!backup.stars && !!backup.progress && backup.stars["backup-test:item1"] === true);

// 端末内の星を消してから、保存したファイルを読み込む
await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
  raw.stars = {};
  localStorage.setItem("tps:v1", JSON.stringify(raw));
});
await page.reload({ waitUntil: "networkidle" });
  await dismissNotices(page);
await page.waitForSelector("#dev-data-title");
page.once("dialog", (d) => void d.accept());
await page.locator('input[type="file"][accept*=".json"]').setInputFiles(backupPath);
await page.getByText("バックアップを読み込みました").waitFor({ timeout: 8000 });
const restored = await page.evaluate(() => JSON.parse(localStorage.getItem("tps:v1") ?? "{}").stars?.["backup-test:item1"] === true);
check("バックアップを読み込むと要復習が復元される", restored);

// 学習履歴のリセット（端末内のみ）
page.once("dialog", (d) => void d.accept());
await page.getByRole("button", { name: /学習履歴をリセット/ }).click();
await page.getByText("学習データをリセットしました").waitFor({ timeout: 8000 });
const afterReset = await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
  return { stars: Object.keys(raw.stars ?? {}).length, progress: Object.keys(raw.progress ?? {}).length };
});
check("学習履歴をリセットすると星と進捗が消える", afterReset.stars === 0 && afterReset.progress === 0, JSON.stringify(afterReset));

// ログイン中のリセットはサーバの進捗も消す（消さないと再読み込みで戻ってしまう）
const serverProgress = await page.evaluate(async () => (await (await fetch("/api/progress")).json()).data?.entries?.length);
check("リセットするとサーバの進捗も消える", serverProgress === 0, JSON.stringify({ serverProgress }));

// ── ログアウト ──
await page.getByRole("button", { name: "ログアウト" }).first().click();
await page.waitForTimeout(1200);
check("ログアウトするとログイン導線に戻る", (await page.locator(".sidenav-login, .topbar-login").count()) >= 1);
const loggedOut = await page.evaluate(async () => (await fetch("/api/progress")).status);
check("ログアウト後の API は 401 になる", loggedOut === 401, String(loggedOut));

check("JSエラーなし", errors.length === 0, errors.slice(0, 5).join(" | "));
await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
