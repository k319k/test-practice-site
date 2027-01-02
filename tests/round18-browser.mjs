// 第95回: 教員が新しい教科（VQ）を追加できる／自作テストは絵文字なしで保存できる回帰テスト
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright";

const BASE = process.env.BASE || "http://localhost:5180";
const BOOK_ID = "round18-vq";
let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log(`PASS ${name}`);
  else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? " :: " + detail : ""}`);
  }
}

function apiClient() {
  const jar = {};
  let csrf = null;
  async function call(method, p, body) {
    const headers = { "content-type": "application/json", origin: BASE, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") };
    if (csrf) headers["x-csrf"] = csrf;
    const res = await fetch(BASE + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(";");
      const i = kv.indexOf("=");
      const k = kv.slice(0, i);
      const v = kv.slice(i + 1);
      if (/Max-Age=0/i.test(sc)) delete jar[k];
      else jar[k] = v;
    }
    const json = await res.json().catch(() => ({}));
    return { status: res.status, ...json };
  }
  return {
    call,
    async login(email) {
      const b = await call("POST", "/api/bootstrap", {});
      csrf = b.data.csrf;
      const s = await call("POST", "/api/auth/email/start", { email, code2: "" });
      const v = await call("POST", "/api/auth/email/verify", { email, code: s.data.devCode, grade: "3", klass: "1", schoolName: "デモ中学校" });
      csrf = v.data.csrf;
      return v;
    },
  };
}

const dir = path.resolve(".void/v3/d1/miniflare-D1DatabaseObject");
const dbFile = fs.readdirSync(dir).find((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
const db = new DatabaseSync(path.join(dir, dbFile));

function cleanupBook() {
  db.prepare("DELETE FROM items WHERE book_id = ?").run(BOOK_ID);
  db.prepare("DELETE FROM books WHERE id = ?").run(BOOK_ID);
}
cleanupBook();
db.prepare("DELETE FROM rate_limits WHERE bucket LIKE 'import:%' OR bucket LIKE 'my-test%' OR bucket LIKE 'email:%'").run();

let browser;
try {
  // 1) 教員が「VQ」という新しい教科で教材を取り込む（絵文字なし）
  const teacher = apiClient();
  await teacher.login("demo.teacher@example.com");
  const imp = await teacher.call("POST", "/api/teacher/books/import", {
    mode: "commit",
    book: {
      id: BOOK_ID,
      subject: "VQ",
      kind: "drill",
      title: "VQ 基本例文",
      items: [
        { no: 1, prompt: "I like apples.", answer: "私はりんごが好きです。" },
        { no: 2, prompt: "She plays tennis.", answer: "彼女はテニスをします。" },
        { no: 3, prompt: "This is my book.", answer: "これは私の本です。" },
      ],
    },
  });
  check("新しい教科名「VQ」で教材を取り込める", imp.status === 200 && !!imp.data?.summary, JSON.stringify(imp).slice(0, 200));
  const boot = await teacher.call("POST", "/api/bootstrap", {});
  const vq = (boot.data?.books ?? []).find((b) => b.id === BOOK_ID);
  check("取り込んだ教材の教科が VQ で返る", vq?.subject === "VQ", JSON.stringify(vq));

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // 生徒としてログイン（ゲストにはサーバー教材を出さない仕様のため）
  await page.goto(BASE + "/login");
  await page.waitForSelector('input[type="email"]');
  await page.locator('input[type="email"]').first().fill("demo.student@example.com");
  const codeP = page.waitForResponse((r) => r.url().includes("/api/auth/email/start") && r.request().method() === "POST");
  await page.locator("#send-code").click();
  const devCode = (await (await codeP).json()).data?.devCode;
  await page.waitForSelector(".code-input");
  await page.locator(".code-input").fill(devCode);
  await page.locator("#login-submit").click();
  await page.waitForTimeout(1000);
  try {
    await page.waitForSelector("#consent", { timeout: 1500 });
    await page.locator("#consent-terms").click();
    const no = page.locator('button.radio-card[data-value="no"]');
    if (await no.count()) await no.click();
    await page.locator("#consent-accept").click();
  } catch { /* 同意済み */ }
  await page.goto(BASE + "/");
  try {
    await page.waitForSelector(".notice-popup .btn", { timeout: 2500 });
    await page.locator(".notice-popup .btn").click();
    await page.waitForSelector(".notice-popup", { state: "detached" }).catch(() => {});
  } catch { /* お知らせなし */ }
  await page.waitForSelector(".subject-tile");
  const tile = page.locator(".subject-tile", { hasText: "VQ" });
  check("ホームに『VQ』の教科タイルが出る", (await tile.count()) === 1, String(await tile.count()));
  if (await tile.count()) {
    const tileText = (await tile.first().innerText()).replace(/\s+/g, " ");
    check("タイルは絵文字なしで、名前の先頭文字を印にする", tileText.includes("V") && tileText.includes("VQ") && !/\p{Extended_Pictographic}/u.test(tileText), tileText);
  }

  // 教材一覧の教科フィルターにも VQ が出る
  await page.goto(BASE + "/books");
  await page.waitForSelector(".books-page");
  const chip = page.locator(".books-page button", { hasText: /^VQ$/ });
  check("教材一覧の教科絞り込みに VQ が出る", (await chip.count()) >= 1, String(await chip.count()));

  // 自作テストを絵文字なしで保存できる
  await page.goto(BASE + "/my");
  await page.waitForSelector("#my-new");
  await page.locator("#my-new").click();
  check("自作テストの画面に絵文字選択が無い", (await page.locator(".emoji-grid").count()) === 0);
  await page.locator("#my-title").fill("社会 一問一答");
  await page.locator("#my-text").fill("日本の首都は？,東京\n");
  await page.locator("#my-save").click();
  await page.waitForSelector("#my-new", { state: "visible", timeout: 8000 });
  const saved = await page.locator(".mastery-row", { hasText: "社会 一問一答" }).count();
  check("絵文字なしで自作テストを保存できる", saved >= 1, String(saved));
  if (saved >= 1) {
    check("一覧の目印は名前の先頭文字になる", (await page.locator(".mastery-row", { hasText: "社会 一問一答" }).first().innerText()).includes("社"));
  }
  check("画面エラーなし", errors.length === 0, JSON.stringify(errors));
} finally {
  if (browser) await browser.close();
  cleanupBook();
  db.prepare("DELETE FROM rate_limits WHERE bucket LIKE 'import:%' OR bucket LIKE 'my-test%' OR bucket LIKE 'email:%'").run();
  // テストで作った自作テストを消す
  const row = db.prepare("SELECT id FROM books WHERE kind='my' AND title='社会 一問一答'").get();
  if (row) db.prepare("DELETE FROM books WHERE id = ?").run(row.id);
}

console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
