// 第79回の回帰テスト: タイマー学習の結果から「もう1セット」でタイマーが消えない
// 使い方: BASE=http://localhost:5180 node tests/round4-browser.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:5180";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log(`PASS ${name}`);
  else { failures++; console.log(`FAIL ${name} ${extra}`); }
};
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
const page = await ctx.newPage();
await page.clock.install();
await page.goto(BASE, { waitUntil: "networkidle" });
await page.evaluate(() => {
  localStorage.clear();
  const raw = { settings: { timerWorkMin: 1, timerBreakMin: 1, timerLongBreakMin: 1, autoSpeak: false, typedEnabled: true } };
  localStorage.setItem("tps:v1", JSON.stringify(raw));
});
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(300);
if (await page.locator(".notice-popup .btn").count()) {
  await page.locator(".notice-popup .btn").click();
  await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
}
await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await page.locator(".book-row").first().click();
await page.waitForSelector(".setup-main");
await page.getByRole("button", { name: "タイマー学習" }).click();
await page.getByRole("button", { name: /はじめる/ }).click();
await page.waitForSelector(".prompt");
check("タイマー学習でタイマーが表示される", (await page.locator('[aria-label="タイマー学習の残り時間"]').count()) === 1);

async function answerWriting() {
  await page.waitForSelector(".write-reveal");
  await page.locator(".write-reveal").click();
  await page.getByRole("button", { name: /○ 書けた/ }).first().click();
  await page.waitForSelector(".verdict");
}

await answerWriting();
// 作業時間を満了させる（1分）
await page.clock.runFor(61_000);
await page.getByRole("button", { name: "次へ" }).click();
await page.waitForTimeout(200);
check("作業時間満了で休憩画面になる", (await page.locator("text=タイマー学習を終了").count()) > 0);
await page.getByRole("button", { name: "タイマー学習を終了" }).click();
await page.waitForURL("**/result", { timeout: 5000 });
await page.waitForTimeout(300);
check("結果画面に「もう1セット」がある", (await page.getByRole("button", { name: "もう1セット" }).count()) === 1);
await page.getByRole("button", { name: "もう1セット" }).click();
await page.waitForSelector(".prompt", { timeout: 5000 });
await page.waitForTimeout(200);
check("もう1セット後もタイマー学習が続く", (await page.locator('[aria-label="タイマー学習の残り時間"]').count()) === 1);
const countText = (await page.locator(".quiz-count").innerText()).trim();
check("もう1セット後は1問目から（1000問セットにならない）", countText === "1問", countText);

// ── 2: ログインタブを切り替えると前のタブのメッセージ・エラーが残らない ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  if (await page.locator(".notice-popup .btn").count()) {
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
  await page.locator(".topbar-login:visible, .sidenav-login:visible").first().click();
  await page.waitForSelector(".login-dialog-content");
  await page.locator('.login-dialog-content input[type="email"]').fill("demo.student@example.com");
  await page.locator("#send-code").click();
  await page.waitForSelector(".code-input", { timeout: 8000 });
  check("コード送信後にメッセージが出る", (await page.locator(".login-dialog-content .notice", { hasText: "コードを送りました" }).count()) === 1);
  await page.getByRole("button", { name: "仮登録へ進む" }).click();
  await page.waitForTimeout(150);
  check("タブ切替で前のタブのメッセージが消える", (await page.locator(".login-dialog-content .notice", { hasText: "コードを送りました" }).count()) === 0);
  await page.getByRole("button", { name: "個人メールでログイン", exact: true }).click();
  await page.locator('.login-dialog-content input[type="email"]').fill("bad");
  await page.locator("#send-code").click();
  await page.waitForTimeout(150);
  check("メール形式エラーが出る", (await page.locator(".login-dialog-content .notice", { hasText: "メールアドレスの形が正しくありません" }).count()) === 1);
  await page.getByRole("button", { name: "仮登録へ進む" }).click();
  await page.waitForTimeout(150);
  check("タブ切替で前のタブのエラーが消える", (await page.locator(".login-dialog-content .notice", { hasText: "メールアドレスの形が正しくありません" }).count()) === 0);
  await ctx.close();
}

// ── 3: 手書きの自作テストを「逆の向き」で始めても、問題文に答えが表示されない ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE + "/my", { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  if (await page.locator(".notice-popup .btn").count()) {
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
  await page.locator("#my-new").click();
  await page.locator("#my-title").fill("手書き逆");
  await page.locator("#my-text").fill("問題A,答えA\n問題B,答えB");
  await page.locator('input[type="checkbox"]').check();
  await page.locator("#my-save").click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "出題" }).first().click();
  await page.waitForSelector(".setup-main");
  await page.locator('[aria-label="出題の向き"] button').nth(1).click();
  await page.getByRole("button", { name: /はじめる/ }).click();
  await page.waitForSelector(".prompt");
  await page.waitForTimeout(200);
  const promptText = (await page.locator(".prompt").innerText()).trim();
  check("逆の向きの手書き自作テストで問題文に答えが出ない", promptText === "問題A" || promptText === "問題B", promptText);
  await page.locator(".write-reveal").click();
  await page.waitForTimeout(200);
  const revealText = (await page.locator(".answer-reveal").innerText()).trim();
  check("逆の向きの手書き自作テストで答えが表示される", revealText.startsWith("答えA") || revealText.startsWith("答えB"), revealText);
  await ctx.close();
}

// ── 4: 教員画面は教員・管理者以外に開けない ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  await page.goto(BASE + "/teacher", { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  check("ゲストが /teacher を開くと教員画面が出ない", (await page.locator("#teacher-forbidden").count()) === 1 && (await page.locator("#class-overview").count()) === 0);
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
  await page.goto(BASE + "/teacher", { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  if (await page.locator(".notice-popup .btn").count()) {
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
  check("生徒が /teacher を開くと教員画面が出ない", (await page.locator("#teacher-forbidden").count()) === 1 && (await page.locator("#class-overview").count()) === 0);
  await ctx.close();
}

// ── 6: 学習中の自作テストを削除しても、ホームの「続きから」が行き止まりにならない ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  async function dismiss() {
    if (await page.locator(".notice-popup .btn").count()) {
      await page.locator(".notice-popup .btn").click();
      await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
    }
  }
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await dismiss();
  await page.goto(BASE + "/my", { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await dismiss();
  await page.locator("#my-new").click();
  await page.locator("#my-title").fill("消すテスト");
  await page.locator("#my-text").fill("Q1,A1\nQ2,A2");
  await page.locator("#my-save").click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "出題" }).first().click();
  await page.waitForSelector(".setup-main");
  await page.getByRole("button", { name: /はじめる/ }).click();
  await page.waitForSelector(".prompt");
  if (await page.locator(".choice").count()) {
    await page.locator(".choice").first().click();
  } else if (await page.locator(".typed-input").count()) {
    await page.locator(".typed-input").fill("x");
    await page.getByRole("button", { name: "答える" }).click();
  } else {
    await page.locator(".write-reveal").click();
    await page.locator(".write-score.ok").click();
  }
  await page.waitForTimeout(200);
  page.once("dialog", (d) => void d.accept());
  await page.locator('button[aria-label="ホームへ戻る"]').click();
  await page.waitForTimeout(500);
  check("中断するとホームが「続きから始める」になる", (await page.locator(".home-start-title").innerText()) === "続きから始める");
  await page.goto(BASE + "/my", { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await dismiss();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "削除" }).first().click();
  await page.waitForTimeout(400);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await dismiss();
  check("学習中の自作テストを削除すると「続きから」が残らない", (await page.locator(".home-start-title").innerText()) !== "続きから始める");
  const activeAfter = await page.evaluate(() => !!JSON.parse(localStorage.getItem("tps:v1") || "{}").activeSession);
  check("削除した自作テストの続きデータが消える", activeAfter === false);
  await page.locator(".home-start").click();
  await page.waitForSelector(".setup-main", { timeout: 5000 });
  check("削除後はホームの開始ボタンから別の教材の設定へ進める", new URL(page.url()).pathname === "/setup");
  await ctx.close();
}

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);
