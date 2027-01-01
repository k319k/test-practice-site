// 教員・管理者画面（共有日程・クラス集計・日別学習・監査ログ・研究用書き出し）の画面テスト。
// ローカルのデモアカウントで動く。本番データには触れない。
// 使い方: npm run dev を起動して BASE=http://localhost:5180 node tests/teacher-admin.mjs
import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:5180";
const shots = process.env.SHOTS ?? "/tmp/opencode/shots";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const errors = [];
async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ja-JP", acceptDownloads: true });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/40[034]|409/.test(m.text())) errors.push("console: " + m.text()); });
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
}

const future = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const today = new Date();
const todayKey = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, "0")}-${String(today.getUTCDate()).padStart(2, "0")}`;

// ── 教員 ──
const t = await newPage();
await login(t, "demo.teacher@example.com");
await t.goto(BASE + "/teacher");
await t.waitForSelector("#class-overview");
await t.waitForTimeout(800);

check("教員画面にクラス別の学習状況がある", (await t.locator("#class-overview .staff-table-class tbody tr").count()) >= 2, `rows=${await t.locator("#class-overview tbody tr").count()}`);
check("教員画面に日別の学習状況がある", (await t.locator("#daily-activity").count()) === 1);
check("教員画面によく間違える項目がある", (await t.locator("#weak-items").count()) === 1);
check("教員画面に閲覧の記録（監査ログ）がある", (await t.locator("#audit-log").count()) === 1);
check("教員画面に共有試験日程の管理がある", (await t.locator("#exam-admin").count()) === 1);
check("管理者でない教員には研究用書き出しが出ない", (await t.locator("#research-export").count()) === 0);

// 共有日程: 登録 → 一覧 → 編集 → 削除
const examDate = future(5);
const examTitle = "E2E共有テスト";
const examForm = t.locator("#exam-admin .exam-shared-form");
await examForm.locator('input[type="date"]').fill(examDate);
await examForm.locator('input[placeholder*="試験"]').fill(examTitle);
await examForm.locator('input[maxlength="500"]').fill("E2Eメモ");
await examForm.getByRole("button", { name: "共有日程を登録" }).click();
await t.locator("#exam-admin .notice", { hasText: "共有日程を登録しました" }).waitFor({ timeout: 8000 });
let row = t.locator("#exam-admin .exam-event-row", { hasText: examTitle });
check("共有試験日程を登録すると一覧に出る", (await row.count()) === 1 && (await row.innerText()).includes(examDate));

await row.getByRole("button", { name: "編集" }).click();
await examForm.locator('input[placeholder*="試験"]').fill(examTitle + "改");
await examForm.getByRole("button", { name: "更新する" }).click();
await t.locator("#exam-admin .notice", { hasText: "共有日程を更新しました" }).waitFor({ timeout: 8000 });
row = t.locator("#exam-admin .exam-event-row", { hasText: examTitle + "改" });
check("共有試験日程を編集できる", (await row.count()) === 1);

t.once("dialog", (d) => void d.accept());
await row.getByRole("button", { name: "削除" }).click();
await t.locator("#exam-admin .notice", { hasText: "共有日程を削除しました" }).waitFor({ timeout: 8000 });
check("共有試験日程を削除できる", (await t.locator("#exam-admin .exam-event-row", { hasText: examTitle + "改" }).count()) === 0);

// 日別の学習状況: 日付・学年・組を選んで表示し、監査ログに残る
const dailyForm = t.locator("#daily-activity .daily-form");
await dailyForm.locator('input[type="date"]').fill(todayKey);
await dailyForm.locator("select").nth(0).selectOption("3");
await t.waitForTimeout(150);
await dailyForm.locator("select").nth(1).selectOption("3-1");
await dailyForm.getByRole("button", { name: "表示" }).click();
await t.locator(".teacher-result-summary").waitFor({ timeout: 10000 });
const summary = await t.locator(".teacher-result-summary").innerText();
check("日別の学習状況を表示できる", summary.includes(todayKey) && summary.includes("3-1") && summary.includes("対象"), summary.slice(0, 120));

// 監査ログに閲覧が残る（画面を再読み込みして取得）
await t.reload({ waitUntil: "networkidle" });
await t.waitForSelector("#audit-log tbody tr");
const auditText = await t.locator("#audit-log").innerText();
check("監査ログに日別学習の閲覧が残る", auditText.includes("日別の学習状況を見た") || auditText.includes("日別"), auditText.slice(0, 200));
check("監査ログに起動ノイズは出ない", !auditText.includes("起動（自分の記録の読み出し）"));
await t.screenshot({ path: `${shots}/ta-01-teacher.png`, fullPage: true });

// ── 管理者: 研究用書き出し ──
const a = await newPage();
await login(a, "demo.admin@example.com");
await a.goto(BASE + "/teacher");
await a.waitForSelector("#research-export");
check("管理者には研究用データの書き出しがある", (await a.locator("#research-export").count()) === 1);
check("管理者には共有日程の管理がある", (await a.locator("#exam-admin").count()) === 1);
a.once("dialog", (d) => void d.accept());
const [download] = await Promise.all([
  a.waitForEvent("download", { timeout: 15000 }),
  a.locator("#research-export").getByRole("button", { name: "JSONで書き出す" }).click(),
]);
const name = download.suggestedFilename();
const path = await download.path();
const dl = path ? readFileSync(path, "utf8") : "";
check("研究用 JSON が research-YYYY-MM-DD.json で書き出される", /^research-\d{4}-\d{2}-\d{2}\.json$/.test(name), name);
let exported = null;
try { exported = JSON.parse(dl); } catch { /* 下の検査で失敗にする */ }
check("書き出した JSON は daily/items/research を持つ", !!exported && Array.isArray(exported.daily) && Array.isArray(exported.items) && Array.isArray(exported.research));
await a.locator("#research-export .notice").waitFor({ timeout: 10000 });
const exportNote = await a.locator("#research-export .notice").innerText();
check("書き出し結果に人数が表示される", /人分を書き出しました/.test(exportNote), exportNote);
check("書き出しの説明に個人情報を含まない記述がある", exportNote.includes("氏名") && exportNote.includes("含まれません"), exportNote);

const auditRows = await a.locator("#audit-log tbody tr").count();
check("管理者の監査ログも表示できる", auditRows > 0, `rows=${auditRows}`);
await a.screenshot({ path: `${shots}/ta-02-admin.png`, fullPage: true });

check("JSエラーなし", errors.length === 0, errors.slice(0, 5).join(" | "));
await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
