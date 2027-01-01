// 出題まわり（向き・書き取り・選択式・選択＋入力・選択肢の数・要復習・中断と再開・結果画面）の画面テスト。
// ゲスト（端末内の記録のみ）で動くため、サーバーのデータには触れない。
// 使い方: npm run dev を起動して BASE=http://localhost:5180 node tests/study-modes.mjs
import { chromium } from "playwright";
import { dismissNotices } from "./helpers.mjs";

const BASE = process.env.BASE ?? "http://localhost:5180";
const shots = process.env.SHOTS ?? "/tmp/opencode/shots";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/40[014]|409/.test(m.text())) errors.push("console: " + m.text()); });

async function openBook(subjectCardText, subjectTileText) {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await dismissNotices(page);
  await page.locator(".book-subject-card", { hasText: subjectCardText }).first().click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-page");
}

async function startSet(size = "5問") {
  await page.getByRole("button", { name: size, exact: true }).click();
  await page.locator("button", { hasText: /をはじめる/ }).last().click();
  await page.waitForSelector(".prompt");
}

async function suspendWithConfirm() {
  page.once("dialog", (d) => void d.accept());
  await page.locator(".quiz-close").click();
  await page.waitForSelector(".home-start");
}

// ── 漢字（書き取り）: 向きの選択・要復習・自己採点・誤答・中断と再開・結果 ──
await openBook("漢字");
const dirLabels = await page.locator('[aria-label="出題の向き"] button').allInnerTexts();
check("漢字は向きを2つから選べる", dirLabels.length === 2 && dirLabels.some((x) => x.includes("読み")) && dirLabels.some((x) => x.includes("書き")), dirLabels.join("/"));
await page.locator('[aria-label="出題の向き"] button').nth(1).click();
check("向きを選ぶと押下状態が変わる", (await page.locator('[aria-label="出題の向き"] button').nth(1).getAttribute("aria-pressed")) === "true");
await page.locator('[aria-label="出題の向き"] button').nth(0).click();
await startSet();

check("書き取りは描画キャンバスがある", (await page.locator("canvas").count()) >= 1);
check("書き取りは最初は自己採点ボタンが無い", (await page.getByRole("button", { name: /書けた/ }).count()) === 0);
const star = page.locator(".quiz-star");
check("要復習ボタンは初期OFF", (await star.getAttribute("aria-pressed")) === "false");
await star.click();
check("要復習に登録できる", (await star.getAttribute("aria-pressed")) === "true");
await page.waitForTimeout(400);
const stars = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("tps:v1") ?? "{}").stars ?? {}));
check("要復習は端末に保存される", stars.length === 1, JSON.stringify(stars));

await page.getByRole("button", { name: "正解を見る" }).click();
check("正解を見ると答えが表示される", await page.locator(".answer-reveal").isVisible());
await page.getByRole("button", { name: "○ 書けた" }).click();
await page.waitForSelector(".verdict");
check("自己採点で判定が出る", await page.locator(".verdict").isVisible());
await page.locator(".verdict .btn.primary").click();
await page.waitForTimeout(200);

// 2問目はわざと×を付けて、結果画面の「間違えた問題」に載るようにする
await page.waitForSelector(".prompt");
const count2 = await page.locator(".quiz-count").innerText();
check("2問目に進むと進捗が 2/5 になる", /2\s*\/\s*5/.test(count2), count2);
await page.getByRole("button", { name: "正解を見る" }).click();
await page.getByRole("button", { name: "× 書けない" }).click();
await page.waitForSelector(".verdict");
check("誤答の判定には正解が表示される", (await page.locator(".verdict").innerText()).includes("正解") || (await page.locator(".answer-reveal").count()) > 0);
await page.locator(".verdict .btn.primary").click();
await page.waitForTimeout(200);

// 中断 → ホームに「続きから始める」→ 再開すると 3/5 から
await suspendWithConfirm();
check("中断するとホームに「続きから始める」が出る", (await page.locator(".home-start-title").innerText()).includes("続きから始める"));
await page.locator(".home-start").click();
await page.waitForSelector(".prompt");
const count3 = await page.locator(".quiz-count").innerText();
check("再開すると続き（3問目）から出る", /^3\s*\//.test(count3.trim()), count3);
check("再開後も要復習の登録が残る", (await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("tps:v1") ?? "{}").stars ?? {}).length)) >= 1);

// 最後まで解いて結果画面へ
let guard = 0;
while (!(await page.locator(".score-hero").count()) && guard++ < 12) {
  if (await page.locator(".verdict").count()) {
    await page.locator(".verdict .btn.primary").click();
    await page.waitForTimeout(150);
    continue;
  }
  if (await page.getByRole("button", { name: "正解を見る" }).count()) {
    await page.getByRole("button", { name: "正解を見る" }).first().click();
    await page.waitForTimeout(100);
    continue;
  }
  if (await page.getByRole("button", { name: "○ 書けた" }).count()) {
    await page.getByRole("button", { name: "○ 書けた" }).first().click();
    await page.waitForTimeout(150);
    continue;
  }
  await page.waitForTimeout(150);
}
check("全問解くと結果画面に点数が出る", (await page.locator(".score-hero").count()) === 1 && await page.locator(".score-hero").isVisible());
await page.screenshot({ path: `${shots}/sm-01-result.png`, fullPage: true });
check("結果画面に3つの操作ボタンがある", (await page.locator(".result-actions .result-action").count()) === 3);
check("わざと間違えた問題が「間違えた問題」に載る", (await page.locator(".wrong-list .wrong-item").count()) >= 1);
await page.locator(".result-action", { hasText: "苦手一覧を見る" }).click();
await page.waitForTimeout(400);
check("「苦手一覧を見る」で記録画面の苦手一覧へ移る", (await page.locator(".bar-chart").count()) >= 1 && /苦手/.test(await page.locator("body").innerText()));

// ── 英単語（選択式）: 選択肢4択・6択、中断と再開 ──
await openBook("英単語");
const engDirs = await page.locator('[aria-label="出題の向き"] button').allInnerTexts();
check("英単語は「英 → 日」「日 → 英」の向きを選べる", engDirs.length === 2 && engDirs.some((x) => x.includes("英")) && engDirs.some((x) => x.includes("日")), engDirs.join("/"));
await page.locator('[aria-label="解答のしかた"] button', { hasText: "選択式" }).click();
await page.locator('[aria-label="選択肢の数"] button', { hasText: "6択" }).click();
await startSet();
check("6択を選ぶと選択肢が6つ出る", (await page.locator(".choice").count()) === 6, `choices=${await page.locator(".choice").count()}`);
await page.waitForTimeout(1300);
await page.locator(".choice").first().click();
await page.waitForSelector(".verdict");
check("選択肢を選ぶと判定が出る", await page.locator(".verdict").isVisible());
await page.locator(".verdict .btn.primary").click();
await page.waitForTimeout(200);
await suspendWithConfirm();
await page.locator(".home-start").click();
await page.waitForSelector(".prompt");
check("英単語も再開すると2問目から続く", /^2\s*\//.test((await page.locator(".quiz-count").innerText()).trim()), await page.locator(".quiz-count").innerText());
await suspendWithConfirm();

// ── 漢字の「書き → 読み」＋選択＋入力: 入力欄と Enter 解答 ──
await openBook("漢字");
await page.locator('[aria-label="出題の向き"] button').nth(1).click();
await page.locator('[aria-label="解答のしかた"] button', { hasText: "選択＋入力" }).click();
await startSet();
check("書き→読み＋選択＋入力では入力欄が出る", (await page.locator(".typed-input").count()) === 1);
await page.locator(".typed-input").fill("x");
await page.keyboard.press("Enter");
await page.waitForSelector(".verdict");
check("入力式でも Enter で判定が出る", await page.locator(".verdict").isVisible());
await page.screenshot({ path: `${shots}/sm-02-typed.png`, fullPage: true });

// 読み上げ設定は設定シートの「画面・音声」にある
await page.locator('.quiz-settings:visible').click();
await page.getByRole("tab", { name: "画面・音声" }).click();
check("出題中の設定シートから読み上げの速さを変えられる", (await page.getByRole("group", { name: "読み上げの速さ" }).count()) === 1);
await page.getByRole("button", { name: "閉じる" }).click();

check("JSエラーなし", errors.length === 0, errors.slice(0, 5).join(" | "));
await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
