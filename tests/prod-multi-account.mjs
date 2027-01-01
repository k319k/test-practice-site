// 本番（https://inkstudy.app）のメールコードログイン以降を複数アカウントで確認する。
// コードはメールで届くため、スクリプトはコード待ちで一時停止し、外からファイルに書く。
// 使い方: BASE=https://inkstudy.app node tests/prod-multi-account.mjs
import { chromium } from "playwright";
import { existsSync, mkdirSync, readFileSync } from "node:fs";

const BASE = (process.env.BASE ?? "https://inkstudy.app").replace(/\/$/, "");
const CODE_DIR = process.env.CODE_DIR ?? "/var/tmp/opencode/prod-codes";
mkdirSync(CODE_DIR, { recursive: true });
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};

async function waitForCode(label) {
  console.log(`NEED_CODE ${label}`);
  const file = `${CODE_DIR}/${label}.txt`;
  const started = Date.now();
  while (Date.now() - started < 8 * 60_000) {
    if (existsSync(file)) {
      const code = readFileSync(file, "utf8").trim();
      if (/^\d{6}$/.test(code)) return code;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`コード待ちタイムアウト: ${label}`);
}

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];
async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/40[0134]|409|429/.test(m.text())) errors.push("console: " + m.text()); });
  return page;
}

async function handleConsentAndNotices(page) {
  await page.waitForTimeout(800);
  if (await page.locator("#consent").count()) {
    await page.locator("#consent-terms").click();
    const no = page.locator('button.radio-card[data-value="no"]');
    if (await no.count()) await no.click();
    await page.locator("#consent-accept").click();
    await page.waitForSelector("#consent", { state: "detached", timeout: 8000 });
    await page.waitForTimeout(500);
  }
  if (await page.locator(".notice-popup .btn").count()) {
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
}

async function loginKnown(page, email, label) {
  await page.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('input[type="email"]');
  await page.locator('input[type="email"]').first().fill(email);
  const p = page.waitForResponse((r) => r.url().includes("/api/auth/email/start"));
  await page.locator("#send-code").click();
  const body = await (await p).json();
  check(`${label}: メールコード送信 API が成功する`, body.ok === true, JSON.stringify(body).slice(0, 160));
  const code = body.data?.devCode ?? (await waitForCode(label));
  await page.locator(".code-input").fill(code);
  const v = page.waitForResponse((r) => r.url().includes("/api/auth/email/verify"));
  await page.locator("#login-submit").click();
  const vb = await (await v).json();
  check(`${label}: メールコードでログインできる`, vb.ok === true && !!vb.data?.user?.id, JSON.stringify(vb).slice(0, 200));
  await handleConsentAndNotices(page);
  return vb.data?.user;
}

async function claimAndLogin(page, { grade, klass, schoolNo, familyName, email, label }) {
  await page.goto(BASE + "/login", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('input[type="email"]');
  await page.getByRole("button", { name: /仮登録へ進む/ }).click();
  await page.locator('input[placeholder="例: 3"]').fill(grade);
  await page.locator("select.input").selectOption(klass);
  await page.locator('input[placeholder="例: 9"]').fill(schoolNo);
  await page.locator('input[placeholder="例: 古泉"]').fill(familyName);
  await page.locator('input[type="email"]').nth(0).fill(email);
  await page.locator('input[type="email"]').nth(1).fill(email);
  const p = page.waitForResponse((r) => r.url().includes("/api/auth/claim/start"));
  await page.locator("#send-code").click();
  const body = await (await p).json();
  check(`${label}: 仮登録 API が名簿と照合してコードを送る`, body.ok === true, JSON.stringify(body).slice(0, 200));
  const code = body.data?.devCode ?? (await waitForCode(label));
  await page.locator(".code-input").fill(code);
  const v = page.waitForResponse((r) => r.url().includes("/api/auth/email/verify"));
  await page.locator("#login-submit").click();
  const vb = await (await v).json();
  check(`${label}: 仮登録アカウントでログインできる`, vb.ok === true && !!vb.data?.user?.id, JSON.stringify(vb).slice(0, 200));
  await handleConsentAndNotices(page);
  return vb.data?.user;
}

async function logout(page) {
  await page.locator('.icon-btn[aria-label="設定"]:visible').first().click();
  await page.getByRole("button", { name: "ログアウト" }).first().click();
  await page.waitForTimeout(1200);
}

async function deleteAccount(page) {
  await page.goto(BASE + "/devices", { waitUntil: "networkidle" });
  await page.waitForSelector("#delete-confirm");
  await page.locator("#delete-confirm").fill("削除");
  page.once("dialog", (d) => void d.accept());
  await page.locator("#delete-account").click();
  await page.waitForTimeout(1800);
}

// ── A: 既存の個人メールアカウント ──
const emailA = process.env.EMAIL_A ?? "k319.k319.k319.k319@gmail.com";
const a = await newPage();
const userA = await loginKnown(a, emailA, "A");
console.log("A user:", JSON.stringify(userA));
await a.waitForSelector(".book-subject-card", { timeout: 15000 });
check("A: ログイン後ホームに教科カードが出る", (await a.locator(".book-subject-card").count()) >= 4);
check("A: サイドバーに利用者情報が出る", (await a.locator(".sidenav-user").count()) >= 1, await a.locator("body").innerText().then((t) => t.slice(0, 120)));

// 出題 → 1問解答 → 中断 → ホームの続きから再開 → 閉じる
await a.locator(".book-subject-card", { hasText: "英単語" }).first().click();
await a.locator(".book-row").first().click();
await a.waitForSelector(".setup-page");
await a.getByRole("button", { name: "5問", exact: true }).click();
await a.locator("button", { hasText: /をはじめる/ }).last().click();
await a.waitForSelector(".prompt");
check("A: 本番で出題画面が開く", await a.locator(".prompt").isVisible());
await a.waitForTimeout(1400);
await a.locator(".choice").first().click();
await a.waitForSelector(".verdict");
check("A: 選択肢を選ぶと判定が出る", await a.locator(".verdict").isVisible());
a.once("dialog", (d) => void d.accept());
await a.locator(".quiz-close").click();
await a.waitForSelector(".home-start");
check("A: 中断するとホームに「続きから始める」が出る", (await a.locator(".home-start-title").innerText()).includes("続きから始める"));
await a.locator(".home-start").click();
await a.waitForSelector(".prompt");
a.once("dialog", (d) => void d.accept());
await a.locator(".quiz-close").click();
await a.waitForSelector(".home-start");

for (const [path, sel, name] of [
  ["/progress", ".bar-chart", "記録画面"],
  ["/ranking", ".ranking-panel", "ランキング画面"],
  ["/devices", "#dev-data-title", "端末画面"],
  ["/my", "#my-new", "自作テスト画面"],
]) {
  await a.goto(BASE + path, { waitUntil: "networkidle" });
  await a.waitForSelector(sel, { timeout: 12000 }).catch(() => {});
  check(`A: 本番で${name}が表示される`, (await a.locator(sel).count()) >= 1);
}
await a.goto(BASE + "/teacher", { waitUntil: "networkidle" });
await a.waitForSelector("#class-overview", { timeout: 12000 }).catch(() => {});
check("A: 管理者アカウントで教員画面（クラス集計）が表示される", (await a.locator("#class-overview").count()) === 1);
check("A: 管理者には研究用データの書き出しがある", (await a.locator("#research-export").count()) === 1);
await logout(a);
check("A: ログアウト後は /api/progress が 401 になる", (await a.evaluate(() => fetch("/api/progress").then((r) => r.status))) === 401);

// ── B: 仮登録（3年1組 D2 デモ生徒2） ──
const b = await newPage();
const userB = await claimAndLogin(b, {
  grade: "3", klass: "1", schoolNo: "D2", familyName: "デモ生徒2",
  email: "k319.k319.k319.k319+prod-b@gmail.com", label: "B",
});
console.log("B user:", JSON.stringify(userB));
await b.waitForSelector(".book-subject-card", { timeout: 15000 });
check("B: 仮登録アカウントでホームに入れる", (await b.locator(".book-subject-card").count()) >= 4);
check("B: 仮登録アカウントは status=provisional・3年1組になる", userB?.status === "provisional" && userB?.grade === "3" && userB?.klass === "1", JSON.stringify(userB));

const testTitle = "本番共有テスト20270102";
await b.goto(BASE + "/my", { waitUntil: "networkidle" });
await b.waitForSelector("#my-new");
await b.locator("#my-new").click();
await b.locator("#my-title").fill(testTitle);
await b.locator("#my-text").fill("問題,答え\napple,りんご\nbook,本\ncat,ねこ\ndog,いぬ\nfish,さかな");
await b.locator('.emoji-btn[title="📖"]').click();
await b.locator("#my-scope-class").check();
await b.locator("#my-save").click();
await b.waitForTimeout(1000);
const bRow = b.locator(".mastery-row", { hasText: testTitle });
check("B: 自作テストをクラス共有で作成できる", (await bRow.count()) === 1 && /クラスに公開/.test(await bRow.innerText()), (await bRow.count()) ? await bRow.innerText() : await b.locator("body").innerText().then((t) => t.slice(0, 200)));

// ── C: 仮登録（同じ3年1組 D3 デモ生徒3） ──
const c = await newPage();
const userC = await claimAndLogin(c, {
  grade: "3", klass: "1", schoolNo: "D3", familyName: "デモ生徒3",
  email: "k319.k319.k319.k319+prod-c@gmail.com", label: "C",
});
console.log("C user:", JSON.stringify(userC));
await c.waitForSelector(".book-subject-card", { timeout: 15000 });
await c.goto(BASE + "/my", { waitUntil: "networkidle" });
await c.waitForSelector(".page-narrow h1");
await c.waitForTimeout(800);
const cRow = c.locator(".mastery-row", { hasText: testTitle });
check("C: 同じクラスの別アカウントに B の共有テストが届く", (await cRow.count()) === 1 && /クラス共有/.test(await cRow.innerText()), (await cRow.count()) ? await cRow.innerText() : await c.locator("body").innerText().then((t) => t.slice(0, 200)));

// 共有テストを5問で出題（4択・端末内のみ）
if (await cRow.count()) {
  await cRow.getByRole("button", { name: "出題" }).click();
  await c.waitForSelector(".setup-page");
  await c.getByRole("button", { name: "5問", exact: true }).click();
  await c.getByRole("button", { name: "5問をはじめる" }).click();
  await c.waitForSelector(".prompt");
  check("C: 共有テストは4択で出題される", (await c.locator(".choice").count()) === 4, `choices=${await c.locator(".choice").count()}`);
  await c.waitForTimeout(1400);
  await c.locator(".choice").first().click();
  await c.waitForSelector(".verdict");
  check("C: 共有テストでも判定が出る", await c.locator(".verdict").isVisible());
  c.once("dialog", (d) => void d.accept());
  await c.locator(".quiz-close").click();
  await c.waitForSelector(".home-start");
}

// ── 後片付け: B を削除すると C から共有テストが消え、C も削除する ──
await deleteAccount(b);
const bGone = await b.evaluate(() => fetch("/api/progress").then((r) => r.status));
check("B: アカウント削除後は /api/progress が 401 になる", bGone === 401, String(bGone));
await c.goto(BASE + "/my", { waitUntil: "networkidle" });
await c.waitForSelector(".page-narrow h1");
await c.waitForTimeout(800);
check("C: B を削除すると共有テストが消える", (await c.locator(".mastery-row", { hasText: testTitle }).count()) === 0);
await deleteAccount(c);
const cGone = await c.evaluate(() => fetch("/api/progress").then((r) => r.status));
check("C: アカウント削除後は /api/progress が 401 になる", cGone === 401, String(cGone));

check("本番の画面 JS エラーなし", errors.length === 0, errors.slice(0, 5).join(" | "));
await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
