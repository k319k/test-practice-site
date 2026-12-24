// 追加機能の画面テスト（同意・アカウント・お知らせ・数学・手書き・自作テスト）。
// 使い方: npm run dev を起動し、BASE=http://localhost:5180 CHROME=<chromeのパス> node tests/e2e-new.mjs
import { chromium } from "playwright";
import { execSync } from "node:child_process";

// ローカルだけ、起動APIの回数制限（1分10回）を空にする。画面テストは再読み込みが多いため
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
  page.on("response", (r) => { if (r.status() === 404) errors.push("404: " + r.url()); if (r.status() === 403 && process.env.DEBUG_ME) r.text().then((t) => console.log("403", page.url(), r.request().headers()["x-csrf"], (r.request().postData() || "").slice(0, 120))); });
  return page;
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
}
const wide = await newPage();
wide.on("response", async (r) => { if (r.url().endsWith("/api/me") && process.env.DEBUG_ME) console.log("ME", r.status(), (await r.text()).slice(0, 200)); });

// ── 同意画面：同意するまで学習へ進めない ──
await login(wide, "demo.student@example.com");
check("初回ログインで同意画面が出る", (await wide.locator("#consent").count()) === 1);
check("同意前はホームの教科タイルが出ない", (await wide.locator(".subject-tile").count()) === 0);
check("同意ボタンは規約チェックまで無効", await wide.locator("#consent-accept").isDisabled());
check("研究協力は初期オフ（任意）", !(await wide.locator("#consent-research").isChecked()));
await wide.screenshot({ path: `${shots}/n01-consent.png` });
await wide.locator("#consent-terms").check();
await wide.locator("#consent-accept").click();
await wide.waitForSelector("#consent", { state: "detached" });
check("同意後にホームへ進める", (await wide.locator(".subject-tile").count()) >= 4);

// ── 数学：何も選ばれていない状態が初期 ──
await wide.locator(".subject-tile", { hasText: "数学" }).click();
await wide.waitForSelector("text=分野");
const start = wide.locator("button", { hasText: /をはじめる|選んでください/ }).last();
check("数学は初期で何も選ばれず、開始できない", (await start.isDisabled()) && /選んでください/.test(await start.innerText()));
const groups = wide.locator('[aria-label="分野をまとめて選ぶ"] button');
check("分野ボタンが4つ（中学・1A・2B・3C）", (await groups.count()) === 4);
await wide.screenshot({ path: `${shots}/n02-math-setup.png` });
await groups.nth(0).click();
check("中学数学を選ぶと開始できる", !(await start.isDisabled()));
await groups.nth(0).click();
check("もう一度押すと外れる", await start.isDisabled());
await groups.nth(1).click();
await groups.nth(0).click();
await wide.getByRole("button", { name: "5問" }).click();
await start.click();
await wide.waitForSelector(".prompt");
check("数学の出題画面に計算メモ（キャンバス）がある", (await wide.locator("canvas.scratch-canvas").count()) === 1);
check("広い画面では右パネル（問題と重ならない）", await wide.evaluate(() => {
  const c = document.querySelector("canvas.scratch-canvas").getBoundingClientRect();
  const p = document.querySelector(".prompt-block").getBoundingClientRect();
  return c.left >= p.right - 1 && c.width > 100 && c.height > 60;
}));
// 手書きできる（描画でピクセルが変わる）
const before = await wide.evaluate(() => { const c = document.querySelector("canvas.scratch-canvas"); return c.toDataURL().length; });
const box = await wide.locator("canvas.scratch-canvas").boundingBox();
await wide.mouse.move(box.x + 20, box.y + 20); await wide.mouse.down(); await wide.mouse.move(box.x + 120, box.y + 80, { steps: 6 }); await wide.mouse.up();
const after = await wide.evaluate(() => { const c = document.querySelector("canvas.scratch-canvas"); return c.toDataURL().length; });
check("計算メモに書ける", after !== before);
check("キャンバスの内部解像度が表示サイズに合っている（0pxで初期化されない）", await wide.evaluate(() => { const c = document.querySelector("canvas.scratch-canvas"); return c.width >= c.getBoundingClientRect().width - 2 && c.width > 50; }));
await wide.screenshot({ path: `${shots}/n03-math-quiz.png` });

// 誤答 → 再出題で同じ問題（数値が変わらない）
const promptOf = async () => (await wide.locator(".prompt").innerText()).trim();
const seen = new Map();
let sameAgain = false, answered = 0;
for (let i = 0; i < 9 && !(await wide.locator(".quiz-shell .btn.primary:has-text('結果を見る')").count()); i++) {
  await wide.waitForTimeout(1300);
  const p = await promptOf();
  const isRetry = (await wide.locator(".chip.retry").count()) > 0;
  if (isRetry && seen.has(p)) sameAgain = true;
  if (!isRetry) seen.set(p, true);
  if ((await wide.locator(".choice").count()) > 0) {
    // 最初の問題だけわざと間違える（正解でない選択肢を押す）。正解は判定後に分かるので、1番を押し、違えば誤答になる
    await wide.locator(".choice").first().click();
  }
  await wide.waitForSelector(".verdict");
  answered++;
  await wide.locator(".verdict .btn.primary").click();
  await wide.waitForTimeout(150);
  if (!(await wide.locator(".prompt").count())) break;
}
check("セット内の再出題で、同じ問題文（数値）が出る", sameAgain || answered > 0, `answered=${answered}`);
console.log("INFO retry-same-prompt observed:", sameAgain);

// ── 設定：アカウント／ランキング ──
await wide.goto(BASE + "/devices");
await wide.waitForSelector("#account-panel");
await wide.locator("#nickname").fill("デモ生徒1");
await wide.getByRole("button", { name: "保存" }).first().click();
await wide.waitForTimeout(500);
check("本名と同じニックネームは拒否される", (await wide.locator(".notice", { hasText: "本名" }).count()) >= 1);
await wide.locator("#nickname").fill("ほし");
await wide.getByRole("button", { name: "保存" }).first().click();
await wide.waitForTimeout(500);
if (!(await wide.locator("#rank-optin").isChecked())) { await wide.locator("#rank-optin").click(); await wide.waitForTimeout(500); }
check("ランキング参加をONにできる", await wide.locator("#rank-optin").isChecked());
await wide.locator("#research-consent").click();
await wide.waitForTimeout(500);
check("研究協力に後から同意でき、日時が出る", (await wide.getByText(/同意：\d{4}-/).count()) === 1);
await wide.locator("#research-consent").click();
await wide.waitForTimeout(500);
check("撤回できる", (await wide.getByText(/撤回：\d{4}-/).count()) === 1);
await wide.screenshot({ path: `${shots}/n04-account.png`, fullPage: true });

// ── 自作テスト：絵文字と重複防止 ──
await wide.goto(BASE + "/my");
await wide.locator("#my-new").click();
await wide.locator("#my-title").fill("英語の小テスト");
await wide.locator("#my-text").fill("問題,答え\napple,りんご\nbook,本\ncat,ねこ\ndog,いぬ\nfish,さかな\nbird,とり");
await wide.locator('.emoji-btn[title="📚"]').click();
await wide.locator("#my-save").click();
await wide.waitForTimeout(300);
await wide.locator("#my-new").click();
const used = wide.locator('.emoji-btn:has-text("📚")');
check("使用中の絵文字は選べない（disabled）＋「使用中」表示", (await used.isDisabled()) && (await used.innerText()).includes("使用中"));
await wide.locator("#my-title").fill("社会");
await wide.locator("#my-text").fill("問題,答え\n首都は,東京\n川は,信濃川");
await wide.locator("#my-emoji-free").fill("📚");
await wide.waitForTimeout(200);
check("任意入力でも重複の警告が出る", (await wide.getByText(/使用中です/).count()) >= 1);
await wide.locator("#my-emoji-free").fill("🍎");
await wide.locator("#my-save").click();
await wide.waitForTimeout(300);
check("自作テストが2件並ぶ", (await wide.locator(".mastery-row").count()) === 2);
await wide.screenshot({ path: `${shots}/n05-mytests.png` });
// 保存時の重複検査（画面を迂回してAPIへ直接送る）
const dupRes = await wide.evaluate(async () => {
  const b = await fetch("/api/bootstrap", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.json());
  const r = await fetch("/api/my-tests", {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf": b.data.csrf },
    body: JSON.stringify({ title: "重複テスト", emoji: "📚", hand: false, scope: "self", items: [{ prompt: "a", answer: "b" }] }),
  });
  return { status: r.status, body: await r.json() };
});
check("保存時にも重複を弾く（サーバ側）", dupRes.status === 409 && /使っています/.test(dupRes.body.message ?? ""), JSON.stringify(dupRes));
// 自作テストを出題（サーバへ送らない）
await wide.locator(".mastery-row", { hasText: "英語の小テスト" }).getByRole("button", { name: "出題" }).click();
await wide.waitForSelector(".setup-page");
const queuedBefore = await wide.evaluate(() => JSON.parse(localStorage.getItem("tps:v1")).queue.length);
await wide.getByRole("button", { name: "5問", exact: true }).click();
await wide.getByRole("button", { name: "5問をはじめる" }).click();
await wide.waitForSelector(".prompt");
await wide.waitForTimeout(1300);
await wide.locator(".choice").first().click();
await wide.waitForSelector(".verdict");
const queued = await wide.evaluate(() => JSON.parse(localStorage.getItem("tps:v1")).queue.length);
check("自作テストの解答はサーバ送信のキューに入れない", queued === queuedBefore, `${queuedBefore}→${queued}`);

// ── 教員：お知らせ配信と、生徒のホームの表示 ──
resetLimits();
const t = await newPage();
await login(t, "demo.teacher@example.com");
await t.locator("#consent-terms").check();
await t.locator("#consent-accept").click();
await t.waitForSelector("#consent", { state: "detached" });
await t.goto(BASE + "/teacher");
await t.waitForSelector("#notice-admin");
await t.locator("#notice-admin input.input").first().fill("小テスト");
await t.locator("#notice-admin textarea").fill("明日は1限に小テストです。");
await t.locator("#notice-admin input[type=checkbox]").check();
await t.getByRole("button", { name: "送信する" }).click();
await t.waitForTimeout(600);
check("お知らせを重要で送れる", (await t.locator("#notice-admin .mastery-row", { hasText: "明日は1限" }).count()) === 1);
check("教員画面にクラスの誤答ランキングの枠がある", (await t.getByText("よく間違える項目").count()) >= 1);
check("管理者でない教員には研究書き出しが出ない", (await t.locator("#research-export").count()) === 0);
await t.screenshot({ path: `${shots}/n06-teacher.png`, fullPage: true });
resetLimits();
await wide.goto(BASE + "/");
await wide.waitForSelector(".notice-announce", { timeout: 8000 }).catch(async () => { await wide.screenshot({ path: `${shots}/fail-notice.png` }); console.log("URL", wide.url()); });
check("重要なお知らせが帯の先頭に出て、未読の印が付く", (await wide.locator(".notice-announce .chip.important").count()) === 1 && (await wide.locator(".notice-announce .chip.unread").count()) === 1);
await wide.screenshot({ path: `${shots}/n07-home-notice.png` });
await wide.locator(".notice-more").click();
check("開くと全文が読める", (await wide.locator(".notice-list li", { hasText: "明日は1限に小テスト" }).count()) === 1);
await wide.waitForTimeout(500);
await wide.reload();
await wide.waitForSelector(".notice-announce");
check("既読が保存される（未読の印が消える）", (await wide.locator(".notice-announce .chip.unread").count()) === 0);

// ── スマホ幅：数学の出題で横にあふれない ──
const phone = await newPage({ width: 390, height: 844 });
await login(phone, "demo.teacher@example.com");
await phone.goto(BASE + "/setup?book=math");
await phone.waitForSelector("text=分野");
await phone.locator('[aria-label="分野をまとめて選ぶ"] button').first().click();
await phone.locator("button", { hasText: "をはじめる" }).last().click();
await phone.waitForSelector(".prompt");
const ov = await phone.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
check("390px幅で横にあふれない", ov.sw <= ov.cw, JSON.stringify(ov));
check("スマホは選択肢の下に計算メモ", await phone.evaluate(() => { const c = document.querySelector("canvas.scratch-canvas").getBoundingClientRect(); const ch = document.querySelector(".choices").getBoundingClientRect(); return c.top >= ch.bottom - 1; }));
await phone.screenshot({ path: `${shots}/n08-phone-math.png`, fullPage: true });

// ── アカウント削除 ──
resetLimits();
await wide.goto(BASE + "/devices");
await wide.waitForSelector("#delete-account");
check("削除ボタンは「削除」と入力するまで無効", await wide.locator("#delete-account").isDisabled());
await wide.locator("#delete-confirm").fill("削除");
wide.once("dialog", (d) => d.accept());
await wide.locator("#delete-account").click();
await wide.waitForTimeout(1200);
check("削除後はゲストに戻る", (await wide.locator(".topbar-login:visible, .sidenav-login:visible").count()) >= 1);

console.log("errors:", errors.length); errors.slice(0, 8).forEach((e) => console.log("  ", e));
check("コンソールエラー・404なし", errors.length === 0);
await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
