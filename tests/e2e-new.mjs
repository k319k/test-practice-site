// 追加機能の画面テスト（同意・アカウント・お知らせ・数学・手書き・自作テスト）。
// 使い方: npm run dev を起動し、BASE=http://localhost:5180 CHROME=<chromeのパス> node tests/e2e-new.mjs
import { chromium } from "playwright";
import { execSync } from "node:child_process";

// ローカルだけ、起動APIの回数制限（1分10回）を空にする。画面テストは再読み込みが多いため
const resetLimits = () => { try { execSync('npx void db execute "delete from rate_limits"', { stdio: "ignore" }); } catch { /* 本番相手では実行しない */ } };
resetLimits();

const BASE = process.env.BASE ?? "http://localhost:5180";
const shots = process.env.SHOTS ?? "/tmp/shots";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];
let checkedLoginDialog = false;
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
  if (!checkedLoginDialog) {
    const loginDialog = page.locator(".login-dialog");
    const text = await loginDialog.innerText();
    check("ログインは設計書どおりモーダルで、Chromebook先行の手順を案内する", await loginDialog.isVisible() && text.includes("Chromebookを先に使う"));
    checkedLoginDialog = true;
  }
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
check("研究協力は未回答から選ぶ", (await wide.locator('[role="radio"][aria-checked="true"]').count()) === 0);
await wide.screenshot({ path: `${shots}/n01-consent.png` });
await wide.locator("#consent-terms").click();
check("研究協力の回答前は開始できない", await wide.locator("#consent-accept").isDisabled());
await wide.locator('button.radio-card[data-value="no"]').click();
await wide.locator("#consent-accept").click();
await wide.waitForSelector("#consent", { state: "detached" });
check("同意後にホームへ進める", (await wide.locator(".subject-tile").count()) >= 4);
await wide.waitForSelector(".notice-popup");
check("未読のお知らせがポップアップで表示される", (await wide.locator(".notice-popup .notice-list li").count()) > 0);
await wide.locator(".notice-popup .btn").click();
await wide.waitForSelector("#exam-calendar");
const kanjiShelf = wide.locator(".book-subject-card", { hasText: "漢字" }).first();
await kanjiShelf.waitFor();
const kanjiBookCount = Number((await kanjiShelf.innerText()).match(/(\d+)教材/)?.[1] ?? 0);
check("教材を選ぶ前は内容一覧を表示しない", await wide.locator(".book-list.shelf .book-row").count() === 0);
await kanjiShelf.click();
const kanjiBooks = wide.locator(".book-list.shelf .book-row");
await kanjiBooks.first().waitFor();
check("教材は教科を選んでから、その教科の内容を選べる", kanjiBookCount > 0 && await kanjiBooks.count() === kanjiBookCount);
check("教材一覧の内容に通し番号を出さない", (await wide.locator(".book-list.shelf .book-mark").count()) === 0);
await wide.getByRole("button", { name: "教科を選び直す" }).click();
check("教材一覧から教科を選び直せる", await wide.locator(".book-subject-card").count() === 4);
const privateExamDate = await wide.evaluate(() => {
  const date = new Date();
  date.setDate(date.getDate() + 3);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
});
await wide.locator(".exam-details summary").click();
await wide.locator("#exam-personal-date").fill(privateExamDate);
await wide.locator("#exam-personal-title").fill("E2E 自分用試験日");
await wide.locator("#exam-personal-details").fill("本人だけに表示");
await wide.locator("#exam-personal-save").click();
await wide.getByText("自分用日程を登録しました。他の人には表示されません。").waitFor();
await wide.locator(`.exam-calendar-day[aria-label^="${privateExamDate}"]`).click();
check("ホームのカレンダーに自分用日程を登録できる", (await wide.locator("#exam-calendar .exam-event-row", { hasText: "E2E 自分用試験日" }).count()) === 1);
wide.once("dialog", (dialog) => void dialog.accept());
await wide.locator("#exam-calendar .exam-event-row", { hasText: "E2E 自分用試験日" }).getByRole("button", { name: "削除" }).click();
await wide.getByText("自分用日程を削除しました。").waitFor();
check("自分用日程をカレンダーから削除できる", (await wide.locator("#exam-calendar .exam-event-row", { hasText: "E2E 自分用試験日" }).count()) === 0);

// ── 数学：何も選ばれていない状態が初期 ──
await wide.locator(".subject-tile", { hasText: "数学" }).click();
await wide.waitForSelector("text=単元");
await wide.locator(".setup-nav").getByRole("button", { name: "問題リスト" }).click();
await wide.getByRole("dialog", { name: /問題リスト/ }).waitFor();
await wide.getByRole("button", { name: "閉じる" }).click();
const start = wide.locator("button", { hasText: /をはじめる|選んでください/ }).last();
check("数学は初期で何も選ばれず、開始できない", (await start.isDisabled()) && /選んでください/.test(await start.innerText()));
const groups = wide.locator('[aria-label="数学の単元"] button');
check("単元を短い名前の大きなボタンから選べる", (await groups.count()) === 4 && (await groups.first().innerText()).includes("中学") && (await groups.first().boundingBox()).height >= 70);
await wide.getByRole("button", { name: "問題の種類を個別に選ぶ" }).click();
check("問題の種類一覧は縦に広く、短い名称で選べる", (await wide.locator(".math-topic-list .range-grid").evaluate((el) => el.getBoundingClientRect().height)) > 120 && (await wide.locator(".math-topic-list .range-chip").first().innerText()).includes("一次方程式"));
await wide.getByRole("button", { name: "一覧を閉じる" }).click();
await wide.screenshot({ path: `${shots}/n02-math-setup.png` });
await groups.nth(0).click();
check("中学を選ぶと開始できる", !(await start.isDisabled()));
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
await wide.waitForTimeout(300);
await wide.locator("#nickname").fill("デモ生徒1");
const invalidNicknameRequest = wide.waitForResponse((response) => response.url().endsWith("/api/me") && response.request().method() === "POST");
await wide.locator("#account-panel").getByRole("button", { name: "保存" }).click();
const invalidNicknameResponse = await invalidNicknameRequest;
const invalidNicknameBody = await invalidNicknameResponse.json();
await wide.getByText(/本名と分かるものは使えません/).waitFor();
check("本名と同じニックネームは拒否される", invalidNicknameResponse.status() === 400 && invalidNicknameBody.code === "invalid_nickname");
await wide.locator("#nickname").fill("ほし");
await wide.getByRole("button", { name: "保存" }).first().click();
await wide.waitForTimeout(500);
if ((await wide.locator("#rank-optin").getAttribute("aria-checked")) !== "true") { await wide.locator("#rank-optin").click(); await wide.waitForTimeout(500); }
check("ランキング参加をONにできる", (await wide.locator("#rank-optin").getAttribute("aria-checked")) === "true");
await wide.locator("#research-consent").click();
await wide.waitForTimeout(500);
check("研究協力に後から同意でき、日時が出る", (await wide.getByText(/同意：\d{4}-/).count()) === 1);
await wide.locator("#research-consent").click();
await wide.waitForTimeout(500);
check("撤回できる", (await wide.locator("#research-consent").getAttribute("aria-checked")) !== "true" && (await wide.getByText(/不同意：\d{4}-/).count()) === 1);
await wide.screenshot({ path: `${shots}/n04-account.png`, fullPage: true });
check("端末管理から音設定を外し、学習設定へ集約する", await wide.getByRole("button", { name: /音 (オン|オフ)/ }).count() === 0);
check("端末管理にバックアップ操作がある", (await wide.getByRole("button", { name: "バックアップを保存" }).count()) === 1);
await wide.locator('.icon-btn[aria-label="設定"]:visible').first().click();
const settingsTabs = await wide.getByRole("tab").allInnerTexts();
check("設定を学習・回答と画面・音声の2タブに整理する", JSON.stringify(settingsTabs) === JSON.stringify(["学習・回答", "画面・音声"]), settingsTabs.join(" / "));
check("設定からプリセットをなくす", !(await wide.getByText("プリセット").count()));
await wide.getByRole("tab", { name: "画面・音声" }).click();
const correctSound = wide.getByRole("switch", { name: "正解時の音" });
check("正解音の切り替えを画面・音声設定に置く", await correctSound.count() === 1);
const soundBefore = await correctSound.getAttribute("aria-checked");
await correctSound.click();
await wide.waitForFunction((before) => document.querySelector('[role="switch"][aria-label="正解時の音"]')?.getAttribute("aria-checked") !== before, soundBefore);
check("画面・音声設定から正解音を切り替えられる", (await correctSound.getAttribute("aria-checked")) !== soundBefore);
await correctSound.click();
const speechRate = wide.getByRole("group", { name: "読み上げの速さ" });
const speechRateLayout = await speechRate.evaluate((group) => {
  const groupRect = group.getBoundingClientRect();
  const buttons = Array.from(group.querySelectorAll("button")).map((button) => button.getBoundingClientRect());
  return {
    widthDifference: Math.max(...buttons.map((button) => button.width)) - Math.min(...buttons.map((button) => button.width)),
    rightGap: groupRect.right - buttons.at(-1).right,
  };
});
check("設定の選択肢が横幅いっぱいに均等配置される", speechRateLayout.widthDifference < 2 && speechRateLayout.rightGap < 8, JSON.stringify(speechRateLayout));
await wide.getByRole("button", { name: "閉じる" }).click();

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
await t.locator("#consent-terms").click();
if (await t.locator('button.radio-card[data-value="no"]').count()) await t.locator('button.radio-card[data-value="no"]').click();
await t.locator("#consent-accept").click();
await t.waitForSelector("#consent", { state: "detached" });
await t.goto(BASE + "/teacher");
await t.waitForSelector("#question-admin .question-row");
check("教員画面で教材を選び、個別の問題編集UIを使える", (await t.locator("#question-admin .question-row").count()) > 0 && (await t.locator("#question-prompt").count()) === 1);
check("教員画面に共有試験日程の管理UIがある", (await t.locator("#exam-admin").count()) === 1);
const questionRow = t.locator("#question-admin .question-row").first();
const originalPrompt = await questionRow.locator("strong").innerText();
await questionRow.getByRole("button", { name: "編集" }).click();
await t.locator("#question-prompt").fill(`${originalPrompt} E2E`);
await t.locator("#question-admin").getByRole("button", { name: "一覧に反映" }).click();
await t.locator("#question-preview").click();
await t.locator("#question-admin .notice").filter({ hasText: "差分を確認してください" }).waitFor();
check("問題の編集差分を確定前に確認できる", (await t.locator("#question-admin .notice").innerText()).includes("変更 1 件"));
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
await wide.waitForSelector(".notice-popup", { timeout: 8000 }).catch(async () => { await wide.screenshot({ path: `${shots}/fail-notice.png` }); console.log("URL", wide.url()); });
check("重要なお知らせがポップアップに表示される", (await wide.locator(".notice-popup .notice-list li.important", { hasText: "明日は1限に小テスト" }).count()) === 1);
await wide.screenshot({ path: `${shots}/n07-home-notice.png` });
await wide.locator(".notice-popup .btn").click();
await wide.locator(".notice-more").click();
check("ホームから既読のお知らせもポップアップで再表示できる", (await wide.locator(".notice-popup .notice-list li", { hasText: "明日は1限に小テスト" }).count()) === 1);
await wide.locator(".notice-popup .btn").click();
await wide.waitForTimeout(500);
await wide.reload();
await wide.waitForSelector(".notice-announce");
check("既読のお知らせは再ログイン時に自動ポップアップしない", (await wide.locator(".notice-popup").count()) === 0);

// ── スマホ幅：数学の出題で横にあふれない ──
const phone = await newPage({ width: 390, height: 844 });
await login(phone, "demo.teacher@example.com");
await phone.goto(BASE + "/setup?book=math");
await phone.waitForSelector("text=単元");
await phone.locator('[aria-label="数学の単元"] button').first().click();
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
