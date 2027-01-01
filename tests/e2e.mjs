import { chromium } from "playwright";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:8787";
const shots = process.env.SHOTS ?? "/tmp/opencode/shots";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log(`PASS ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name} ${extra}`);
  }
};

// ローカルで回すときだけ、メール送信のレート制限（1時間3回）を消す。
// 本番URLに対しては実行しない（データを触らない）。
if (BASE.includes("localhost") || BASE.includes("127.0.0.1")) {
  // Void のローカル D1 は .void 配下。wrangler ではなく void で消す
  try {
    execSync("npx void db execute \"delete from rate_limits\"", { stdio: "ignore", cwd: process.cwd() });
  } catch {
    console.log("NOTE: レート制限のリセットに失敗しました（既に上限ならログインで429になります）");
  }
}


/** 初回ログイン後の利用規約の同意（必須）。研究への協力は任意なので入れない */
async function acceptConsent() {
  try {
    await page.waitForSelector("#consent", { timeout: 2500 });
    await page.locator("#consent-terms").click();
    const no = page.locator('button.radio-card[data-value="no"]');
    if (await no.count()) await no.click();
    await page.locator("#consent-accept").click();
    await page.waitForSelector("#consent", { state: "detached" });
  } catch {
    // 同意画面が無い（既に同意済み）ときはそのまま進む
  }
  await page.waitForTimeout(400);
  if (await page.locator(".notice-popup .btn").count()) {
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
}

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
const page = await ctx.newPage();
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("401")) console.log("CONSOLE ERROR:", m.text());
});
page.on("pageerror", (e) => {
  failures++;
  console.log("PAGE ERROR:", e.message);
});

/** PC は左バー（1024px 以上）かヘッダーの横ナビ、スマホは下タブ */
async function navLink(name) {
  for (const sel of [".sidenav-link", ".desknav-link", ".tab"]) {
    const el = page.locator(sel, { hasText: name }).first();
    if (await el.isVisible().catch(() => false)) return el;
  }
  return page.locator(".sheet-link", { hasText: name }).first();
}

/** 参照の導線: 行き先はナビ、無ければ右上の歯車 → 設定シート */
async function openViaSettings(name) {
  const link = await navLink(name);
  if (await link.isVisible().catch(() => false)) {
    await link.click();
    return;
  }
  await page.locator('.icon-btn[aria-label="設定"]:visible').first().click();
  // 設定は「学習・回答」「画面・音声」の2タブに分かれた。
  // ねらいの項目が別タブなら画面・音声を開いてから押す
  let target = page.locator(".sheet-link", { hasText: name }).first();
  if (!(await target.isVisible().catch(() => false))) {
    const displayTab = page.getByRole("tab", { name: "画面・音声" });
    if (await displayTab.count()) await displayTab.click();
  }
  target = page.locator(".sheet-link", { hasText: name }).first();
  await target.click();
}

async function playSet(maxSteps = 40) {
  for (let i = 0; i < maxSteps; i++) {
    if (await page.locator(".score-hero").count()) return true;
    if (await page.getByRole("button", { name: /結果を見る/ }).count()) {
      await page.getByRole("button", { name: /結果を見る/ }).first().click();
      await page.waitForTimeout(200);
      continue;
    }
    if (await page.locator(".verdict").count()) {
      await page.getByRole("button", { name: /次へ/ }).first().click();
      await page.waitForTimeout(150);
      continue;
    }
    if (await page.locator(".choice").count()) {
      await page.locator(".choice").first().click();
      await page.waitForSelector(".verdict", { timeout: 5000 });
      continue;
    }
    if (await page.locator(".typed-input").count()) {
      await page.locator(".typed-input").fill("test");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(250);
      continue;
    }
    if (await page.getByRole("button", { name: "正解を見る" }).count()) {
      await page.getByRole("button", { name: "正解を見る" }).first().click();
      await page.waitForTimeout(150);
      continue;
    }
    if (await page.getByRole("button", { name: /○ 書けた/ }).count()) {
      await page.getByRole("button", { name: /○ 書けた/ }).first().click();
      await page.waitForSelector(".verdict", { timeout: 5000 });
      continue;
    }
    await page.waitForTimeout(200);
  }
  return (await page.locator(".score-hero").count()) > 0;
}

await page.goto(BASE, { waitUntil: "networkidle" });

await page.waitForSelector(".book-subject-card");
// 未読のお知らせは初回にポップアップで出る。閉じてから操作する
if (await page.locator(".notice-popup .btn").count()) {
  await page.locator(".notice-popup .btn").click();
  await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
}
check("home renders app title", (await page.title()).includes("テスト等練習"));
// 1024px 以上はヘッダーを左バーへ移すので、サイト名はバーの先頭に出る
check("site title is visible", (await page.locator("h1.app-title:visible, .sidenav-title:visible").first().innerText()).includes("テスト等練習サイト"));
// ヘッダーは「アカウント＋設定」の1段。ランキングは行き先の並びに移した
check("header has one visible settings button", (await page.locator('.icon-btn[aria-label="設定"]:visible').count()) === 1);
check("nav has ranking", await (await navLink("ランキング")).isVisible());
check("nav has icons", (await page.locator(".sidenav-ico svg, .desknav-ico svg, .tab svg").count()) >= 4);
check("home lists subjects for book selection", (await page.locator(".book-subject-card").count()) === 4);
check("home has stat strip", (await page.locator(".stat-pair .stat").count()) === 2);
check("home has subject tiles", (await page.locator(".subject-tile").count()) === 4);
check("footer has no server note", (await page.locator(".footer").innerText()).includes("外部フォント") === false);
await page.screenshot({ path: `${shots}/01-home.png`, fullPage: true });

// 教材一覧は教科を選んでから内容を選ぶ
await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
check("home filters books by selected subject", (await page.locator(".book-row").count()) > 0 && (await page.locator("#shelf-head").innerText()).includes("漢字"));
await page.locator(".book-row").first().click();
await page.waitForSelector(".seg");
check("setup shows size choices", (await page.locator(".seg button").count()) >= 3);
check("setup hides range list until asked", (await page.locator(".range-chip").count()) === 0);
await page.getByRole("button", { name: /範囲をえらぶ/ }).click();
await page.waitForSelector(".range-chip");
check("setup opens range list", (await page.locator(".range-chip").count()) > 0);
await page.screenshot({ path: `${shots}/02-setup.png`, fullPage: true });

await page.getByRole("button", { name: "5問" }).click();
await page.getByRole("button", { name: "5問をはじめる" }).click();
await page.waitForSelector(".prompt");
check("quiz starts", await page.locator(".prompt").isVisible());
check("quiz has progress cells", (await page.locator(".pcell").count()) >= 5);
await page.screenshot({ path: `${shots}/03-quiz.png`, fullPage: true });

const choiceCount = await page.locator(".choice").count();
if (choiceCount > 0) {
  await page.locator(".choice").first().click();
  await page.waitForSelector(".verdict");
  check("choice answer shows verdict", await page.locator(".verdict").isVisible());
  await page.screenshot({ path: `${shots}/04-verdict.png`, fullPage: true });
} else {
  // 書き取りは「正解を見る」→「○ 書けた」で自己採点する。判定が出たことを見る
  await page.getByRole("button", { name: "正解を見る" }).click();
  await page.waitForSelector(".answer-reveal");
  check("writing reveals the answer", await page.locator(".answer-reveal").isVisible());
  await page.getByRole("button", { name: /○ 書けた/ }).click();
  await page.waitForSelector(".verdict");
  check("writing self score shows verdict", await page.locator(".verdict").isVisible());
}

const done = await playSet();
check("result screen shows score", done);
await page.screenshot({ path: `${shots}/05-result.png`, fullPage: true });

// 未ログインの解答は /api/sync が 401 になる。応答が返っている失敗で
// 「オフラインです」を出さないこと（2026-12-12 に実測で再現した不具合）
await page.getByRole("button", { name: "ホーム" }).first().click();
await page.waitForTimeout(500);
const afterFail = await page.locator("body").innerText();
check("401 does not show the offline banner", !afterFail.includes("オフラインです"));
check("footer stays online after 401", (await page.locator(".footer-status").innerText()).includes("オンライン"));

await openViaSettings("記録");
await page.waitForSelector(".bar-chart", { timeout: 8000 });
check("progress shows chart", await page.locator(".bar-chart").isVisible());
check("progress URL is /progress", new URL(page.url()).pathname === "/progress", page.url());
check("tab title follows the screen", (await page.title()).startsWith("記録"), await page.title());
await page.screenshot({ path: `${shots}/06-progress.png`, fullPage: true });

await (await navLink("ランキング")).click();
await page.waitForTimeout(800);
check("ranking page opens", (await page.locator("main h1").first().innerText()).includes("ランキング"));
check("ranking URL is /ranking", new URL(page.url()).pathname === "/ranking", page.url());
await page.screenshot({ path: `${shots}/07-ranking.png`, fullPage: true });
// ランキングから画面内の導線で戻れること
await page.locator(".page-back").click();
await page.waitForTimeout(300);
check("ranking has a back link", (await page.locator(".home-start").count()) === 1);
// スマホの戻る操作（ブラウザの戻る）1回でもホームへ戻れること
await (await navLink("ランキング")).click();
await page.waitForTimeout(400);
await page.goBack();
await page.waitForTimeout(400);
check("browser back returns home", (await page.locator(".home-start").count()) === 1);
check("browser back returns the home URL", new URL(page.url()).pathname === "/", page.url());
await page.locator(".topbar-login:visible, .sidenav-login:visible").first().click();
await page.waitForSelector(".login-grid");
await page.locator('input[type="email"]').first().fill("demo.student@example.com");
// 画面のボタンで1回だけ送り、その応答からデモ用コードを取る
const codePromise = page.waitForResponse((r) => r.url().includes("/api/auth/email/start") && r.request().method() === "POST");
await page.locator("#send-code").click();
const devCode = (await (await codePromise).json()).data.devCode;
if (!devCode) throw new Error("devCode が返りませんでした（DEMO_EMAILS 設定を確認）");
await page.waitForSelector(".code-input");
await page.locator(".code-input").fill(devCode);
await page.locator("#login-submit").click();
await page.waitForTimeout(1500);
await acceptConsent();
await page.waitForTimeout(400);
if (await page.locator(".notice-popup .btn").count()) {
  await page.locator(".notice-popup .btn").click();
  await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
}
check("login through demo code", (await page.locator(".sidenav-user, .topbar-user").count()) >= 1);
await page.screenshot({ path: `${shots}/08-loggedin.png`, fullPage: true });

await openViaSettings("端末");
await page.waitForSelector("main h1");
check("devices page shows current device", (await page.locator(".badge.sync").count()) >= 1 || (await page.getByText("この端末").count()) >= 1);
await page.screenshot({ path: `${shots}/09-devices.png`, fullPage: true });

await openViaSettings("ホーム");
await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await page.waitForSelector(".book-row");
await page.locator(".book-row", { hasText: "漢字テスト" }).first().click();
await page.waitForSelector(".seg");
await page.getByRole("button", { name: "5問" }).click();
await page.getByRole("button", { name: "5問をはじめる" }).click();
await page.waitForSelector(".prompt");
check("kanji quiz shows writing pad", (await page.locator("canvas").count()) === 1);
check("writing starts without score buttons", (await page.getByRole("button", { name: /書けた/ }).count()) === 0);
check("writing has reveal button", (await page.getByRole("button", { name: "正解を見る" }).count()) === 1);
await page.getByRole("button", { name: "正解を見る" }).click();
check("writing shows the answer in the card", (await page.locator(".answer-reveal").count()) === 1);
check("writing has self score buttons", (await page.getByRole("button", { name: /書けた/ }).count()) === 1);
await page.screenshot({ path: `${shots}/10-writing.png`, fullPage: true });

// T1: 教員は監査ログを見られる。生徒は見られない（403）
await openViaSettings("ログアウト");
await page.waitForTimeout(600);
await page.locator(".topbar-login:visible, .sidenav-login:visible").first().click();
await page.waitForSelector(".login-grid");
await page.locator('input[type="email"]').first().fill("demo.teacher@example.com");
const tCodePromise = page.waitForResponse((r) => r.url().includes("/api/auth/email/start") && r.request().method() === "POST");
await page.locator("#send-code").click();
const tCode = (await (await tCodePromise).json()).data.devCode;
if (!tCode) throw new Error("教員の devCode が返りませんでした");
await page.waitForSelector(".code-input");
await page.locator(".code-input").fill(tCode);
await page.locator("#login-submit").click();
await page.waitForTimeout(1500);
await acceptConsent();
await openViaSettings("教員");
await page.waitForSelector("text=閲覧の記録（監査ログ）", { timeout: 8000 });
await page.waitForTimeout(800);
const auditRows = await page.locator(".panel", { hasText: "閲覧の記録（監査ログ）" }).locator("tbody tr").count();
check("audit log shows entries for teacher", auditRows > 0, `rows=${auditRows}`);
const auditText = await page.locator(".panel", { hasText: "閲覧の記録（監査ログ）" }).innerText();
// 起動（自分の記録の読み出し）は監査の対象外なので、一覧に出さない
check("audit log hides bootstrap noise", !auditText.includes("起動（自分の記録の読み出し）"));
check("audit log has class analytics entry", auditText.includes("クラスの集計を見た"));
await page.screenshot({ path: `${shots}/12-audit.png`, fullPage: true });

// 回線を本当に切ったときだけオフライン表示になり、戻すと消える
await openViaSettings("ホーム");
await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await page.waitForSelector(".book-row");
await ctx.setOffline(true);
await page.waitForTimeout(700);
check("offline banner appears when the network is down", (await page.locator("body").innerText()).includes("オフラインです"));
await ctx.setOffline(false);
await page.waitForTimeout(900);
check("offline banner clears when back online", !(await page.locator("body").innerText()).includes("オフラインです"));

const m = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ja-JP", isMobile: true });
const mp = await m.newPage();
await mp.goto(BASE, { waitUntil: "networkidle" });
if (await mp.locator(".notice-popup .btn").count()) {
  await mp.locator(".notice-popup .btn").click();
  await mp.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
}
await mp.screenshot({ path: `${shots}/11-mobile.png`, fullPage: true });
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
check("mobile has no horizontal overflow", !overflow);

// セット設定の開始ボタンが下タブに隠れると、押したつもりで別画面が開く（監査13回目・高）
await mp.locator(".book-subject-card", { hasText: "漢字" }).first().click();
await mp.locator(".book-row", { hasText: "漢字" }).first().click();
await mp.waitForSelector(".setup-page");
await mp.waitForTimeout(200);
const cta = await mp.evaluate(() => {
  const all = [...document.querySelectorAll("button")].filter((x) => /問をはじめる/.test(x.textContent) && x.getBoundingClientRect().height > 0);
  const b = all[0];
  const r = b.getBoundingClientRect();
  const tab = document.querySelector(".tabbar");
  const tabTop = tab && getComputedStyle(tab).display !== "none" ? tab.getBoundingClientRect().top : window.innerHeight;
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { count: all.length, top: r.top, bottom: r.bottom, tabTop, hit: hit ? hit.closest("button") === b : false };
});
check("mobile setup start is above the tab bar", cta.top >= 0 && cta.bottom <= cta.tabTop + 0.5);
check("mobile setup start is the top element", cta.hit);
check("mobile setup has one start button", cta.count === 1);

// 判定カードに「次へ」を入れたので、390×844 で選択式の判定後に12px切れた（でしー14回目・中）。
// 書き取りの判定後も同じ位置に来るので、主ボタンが画面内かをここで見る
await mp.getByRole("button", { name: "5問" }).click();
await mp.getByRole("button", { name: "5問をはじめる" }).click();
await mp.waitForSelector(".prompt");
await mp.getByRole("button", { name: "正解を見る" }).click();
await mp.getByRole("button", { name: /○ 書けた/ }).click();
await mp.waitForSelector(".verdict");
const quizNext = await mp.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find((x) => ["次へ", "結果を見る"].includes(x.textContent.trim()));
  const r = b.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, vh: window.innerHeight };
});
check("mobile quiz next is in the viewport", quizNext.top >= 0 && quizNext.bottom <= quizNext.vh + 0.5);

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
