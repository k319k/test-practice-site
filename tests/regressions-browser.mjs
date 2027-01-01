// 監査で見つかった画面側の不具合（数学の選択式判定・IME確定Enter・タイマー表示・
// 連打時の進捗・判定中の中断復帰・記録画面の苦手/定着・バックアップ復元）の回帰テスト。
// 使い方: npm run dev を起動し、BASE=http://localhost:5180 node tests/regressions-browser.mjs
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://localhost:5180";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log(`PASS ${name}`);
  else { failures++; console.log(`FAIL ${name} ${extra}`); }
};

// 数学の期待値はブラウザと同じ種（Math.random を固定）から Node 側で再現する
const expectedMath = JSON.parse(execFileSync("node_modules/.bin/tsx", ["-e", `
import fs from "node:fs";
import { genMath, mathChoices, parseGen } from "./src/engine/math.ts";
const d = JSON.parse(fs.readFileSync("public/data/math.json", "utf8"));
const tpl = parseGen(d[0].items[0].gen)!;
const seed = Math.floor(0.42 * 4294967296) >>> 0;
const g = genMath(tpl, seed);
console.log(JSON.stringify({ answer: g.answer, choiceAnswer: g.kind === "expr" ? g.answer : g.answerText, choices: mathChoices(g, seed) }));
`], { encoding: "utf8" }).trim());

const browser = await chromium.launch();
const errors = [];
const settle = async (p) => {
  await p.waitForTimeout(300);
  if (await p.locator(".notice-popup .btn").count()) {
    await p.locator(".notice-popup .btn").click();
    await p.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  }
  if (await p.locator("#consent").count()) {
    await p.locator("#consent-terms").click();
    const no = p.locator('button.radio-card[data-value="no"]');
    if (await no.count()) await no.click();
    await p.locator("#consent-accept").click();
    await p.waitForSelector("#consent", { state: "detached" });
  }
};

// ── F1: 数学の選択式で正解を選ぶと正解になる ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.addInitScript(() => { Math.random = () => 0.42; });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    raw.settings = { ...(raw.settings ?? {}), typedEnabled: false };
    localStorage.setItem("tps:v1", JSON.stringify(raw));
  });
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  await page.locator(".subject-tile", { hasText: "数学" }).click();
  await page.waitForSelector('[aria-label="数学の単元"] button');
  await page.getByRole("button", { name: "問題の種類を個別に選ぶ" }).click();
  await page.locator(".math-topic-list .range-chip").first().click();
  await page.getByRole("button", { name: "5問" }).click();
  await page.locator("button", { hasText: /をはじめる/ }).last().click();
  await page.waitForSelector(".prompt");
  const choices = await page.locator(".choice").allInnerTexts();
  const labels = choices.map((t) => t.replace(/^\d+\s*/, "").trim());
  check("数学の選択肢がエンジンと同じ組み合わせで出る", JSON.stringify(labels) === JSON.stringify(expectedMath.choices), JSON.stringify({ labels, expected: expectedMath.choices }));
  await page.locator(".choice", { hasText: new RegExp(`^\\d+\\s*${expectedMath.choiceAnswer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }).click();
  await page.waitForSelector(".verdict");
  check("数学の選択式で正解を選ぶと正解になる", (await page.locator(".verdict").getAttribute("class")).includes("ok") && (await page.locator(".verdict").innerText()).includes("正解！"), await page.locator(".verdict").innerText());
  check("数学の正解選択肢が正解として強調される", (await page.locator(".choice.correct").count()) === 1);
  await ctx.close();
}

// ── 端末内データだけで動く画面テスト ──
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/40[014]|409|429/.test(m.text())) errors.push("console: " + m.text()); });
await page.clock.install();
await page.goto(BASE, { waitUntil: "networkidle" });

const startKanji = async (timer = false) => {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await settle(page);
  await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-main");
  if (timer) {
    await page.getByRole("button", { name: "タイマー学習" }).click();
    await page.getByRole("button", { name: "タイマー学習をはじめる" }).click();
  } else {
    await page.getByRole("button", { name: "5問" }).click();
    await page.getByRole("button", { name: "5問をはじめる" }).click();
  }
  await page.waitForSelector(".prompt");
};

// ── F5: タイマー学習の進捗が「1/1000」にならない ──
{
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    const t = { workMin: 1, breakMin: 1, longBreakMin: 2 };
    raw.settings = { ...(raw.settings ?? {}), typedEnabled: true, timerBySubject: { kanji: t, english: t, math: t, my: t } };
    localStorage.setItem("tps:v1", JSON.stringify(raw));
  });
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  await startKanji(true);
  const count = await page.locator(".quiz-count").innerText();
  check("タイマー学習の進捗は「1問」と出る", count.trim() === "1問", count);
  await page.locator(".quiz-close").click();
  page.once("dialog", (d) => void d.accept());
  await page.waitForTimeout(200);
}

// ── F7: 連打（1.2秒未満）のあと進捗の現在位置がずれない ──
{
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    raw.activeSession = null;
    localStorage.setItem("tps:v1", JSON.stringify(raw));
  });
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  await startKanji(false);
  if (await page.locator(".choice").count()) {
    await page.locator(".choice").first().click();
  } else {
    await page.getByRole("button", { name: "正解を見る" }).click();
    await page.getByRole("button", { name: /○ 書けた/ }).first().click();
  }
  await page.waitForSelector(".verdict");
  const verdict = await page.locator(".verdict").innerText();
  if (verdict.includes("1.2秒未満")) {
    await page.getByRole("button", { name: "次へ" }).click();
    await page.waitForTimeout(100);
    check("連打のあと進捗セルに薄い記録が残らない", (await page.locator(".pcell.dim").count()) === 0);
    check("連打のあと現在位置が1問目のまま", (await page.locator(".pcell.now").count()) === 1 && (await page.locator(".quiz-count").innerText()).trim() === "1/5", await page.locator(".quiz-count").innerText());
  } else {
    // 実行が遅く1.2秒を超えた場合でも、記録済みのセルと現在位置が一致していること
    await page.getByRole("button", { name: "次へ" }).click();
    await page.waitForTimeout(100);
    check("記録後の進捗は2問目になる", (await page.locator(".quiz-count").innerText()).trim() === "2/5", await page.locator(".quiz-count").innerText());
  }
  await page.locator(".quiz-close").click();
  await page.waitForTimeout(100);
  await page.goto(BASE, { waitUntil: "networkidle" });
}

// ── F2: 判定表示中に中断 → 再開で、解答済みの問題を出し直さない ──
{
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    raw.activeSession = null;
    localStorage.setItem("tps:v1", JSON.stringify(raw));
  });
  await page.reload({ waitUntil: "networkidle" });
  await settle(page);
  await startKanji(false);
  const answeredPrompt = (await page.locator(".prompt").innerText()).trim();
  if (await page.locator(".choice").count()) {
    await page.locator(".choice").first().click();
  } else {
    await page.getByRole("button", { name: "正解を見る" }).click();
    await page.getByRole("button", { name: /○ 書けた/ }).first().click();
  }
  await page.waitForSelector(".verdict");
  page.once("dialog", (d) => void d.accept());
  await page.locator(".quiz-close").click();
  await page.waitForSelector(".home-start", { timeout: 5000 });
  const resume = page.getByRole("button", { name: /続きから/ }).first();
  check("中断後に続きから再開できる", (await resume.count()) === 1);
  await resume.click();
  await page.waitForSelector(".prompt");
  const resumedPrompt = (await page.locator(".prompt").innerText()).trim();
  check("判定中に中断して再開しても解答済みの問題を出し直さない", resumedPrompt !== answeredPrompt, JSON.stringify({ answeredPrompt, resumedPrompt }));
  await page.locator(".quiz-close").click();
  await page.waitForTimeout(100);
  await page.goto(BASE, { waitUntil: "networkidle" });
}

// ── F3: 入力式で IME の変換確定 Enter では解答しない ──
{
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    raw.activeSession = null;
    raw.settings = { ...(raw.settings ?? {}), typedEnabled: true };
    localStorage.setItem("tps:v1", JSON.stringify(raw));
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await settle(page);
  await page.locator(".book-subject-card", { hasText: "漢字" }).first().click();
  await page.locator(".book-row").first().click();
  await page.waitForSelector(".setup-main");
  await page.locator('[aria-label="出題の向き"] button').nth(1).click();
  await page.locator('[aria-label="解答のしかた"] button', { hasText: "選択＋入力" }).click();
  await page.getByRole("button", { name: "5問" }).click();
  await page.getByRole("button", { name: "5問をはじめる" }).click();
  await page.waitForSelector(".prompt");
  if (await page.locator(".typed-input").count()) {
    const input = page.locator(".typed-input");
    await input.fill("あ");
    await input.evaluate((el) => {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, isComposing: true }));
    });
    await page.waitForTimeout(200);
    check("IME 変換確定の Enter では解答しない", (await page.locator(".verdict").count()) === 0);
    await input.evaluate((el) => {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
    });
    await page.waitForSelector(".verdict", { timeout: 3000 });
    check("通常の Enter では解答できる", (await page.locator(".verdict").count()) === 1);
  } else {
    check("入力式の問題を出せる", false, "typed-input が出なかった");
  }
  page.once("dialog", (d) => void d.accept());
  await page.locator(".quiz-close").click();
  await page.waitForTimeout(100);
}

// ── F8/F9: 記録画面の苦手一覧（fwd/rev 重複）と定着率（rev 反映）──
{
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
    raw.activeSession = null;
    raw.progress = {
      "3-1|1|fwd": { asked: 2, correct: 0, err: 2, level: 0 },
      "3-1|1|rev": { asked: 1, correct: 0, err: 1, level: 0 },
      "3-1|2|rev": { asked: 3, correct: 3, err: 0, level: 3 },
    };
    localStorage.setItem("tps:v1", JSON.stringify(raw));
  });
  await page.goto(BASE + "/progress", { waitUntil: "networkidle" });
  await settle(page);
  await page.waitForSelector(".wrong-table");
  const rows = page.locator(".wrong-table tbody tr");
  check("苦手一覧に同じ項目が fwd/rev で重複しない", (await rows.count()) === 1, String(await rows.count()));
  check("苦手一覧の誤答数は fwd/rev の合算", (await rows.first().locator("td").last().innerText()).trim() === "3", await rows.first().innerText());
  const mastery = await page.locator(".mastery-row").first().innerText();
  check("定着率が rev（書き→読み）の学習も反映する", mastery.includes("50%"), mastery);
}

// ── F10: バックアップ読み込みはマージではなく置き換え ──
{
  await page.goto(BASE + "/devices", { waitUntil: "networkidle" });
  await settle(page);
  const payload = JSON.stringify({
    version: 2,
    exportedAt: new Date().toISOString(),
    settings: { typedEnabled: false },
    stars: { "sample-en|1|fwd": true },
    progress: { "sample-en|1|fwd": { asked: 1, correct: 1, err: 0, level: 1 } },
  });
  page.once("dialog", (d) => void d.accept());
  await page.locator('input[type="file"]').setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(payload) });
  await page.waitForTimeout(400);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("tps:v1") ?? "{}"));
  check("バックアップ読み込みで以前の進捗が残らない", Object.keys(stored.progress ?? {}).join(",") === "sample-en|1|fwd", Object.keys(stored.progress ?? {}).join(","));
  check("バックアップ読み込みで以前の星が残らない", Object.keys(stored.stars ?? {}).join(",") === "sample-en|1|fwd", Object.keys(stored.stars ?? {}).join(","));
  check("バックアップの設定が反映される", stored.settings?.typedEnabled === false);
}

check("JSエラーなし", errors.length === 0, errors.join("; "));
await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
