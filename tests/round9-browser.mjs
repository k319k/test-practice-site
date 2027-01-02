// 第86回: 番号なし（uid）で取り込んだ教材で、項目がすべて同じ ID に潰れて
// 進捗が混ざり、同期が unknown_item で拒否される不具合の回帰テスト
import { chromium } from "playwright";
import { dismissNotices } from "./helpers.mjs";

const BASE = process.env.BASE || "http://localhost:5180";
const BOOK_ID = "uid-round9";
const TITLE = "UID取込テスト";

function apiClient() {
  const jar = {};
  let csrf = null;
  async function call(method, path, body) {
    const headers = { "content-type": "application/json", cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") };
    if (csrf) headers["x-csrf"] = csrf;
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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

let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log(`PASS ${name}`);
  else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? " :: " + detail : ""}`);
  }
}

// 教員で番号なし（uid のみ）の英単語教材を取り込む
const teacher = apiClient();
await teacher.login("demo.teacher@example.com");
const imported = await teacher.call("POST", "/api/teacher/books/import", {
  mode: "commit",
  book: {
    id: BOOK_ID,
    subject: "english",
    kind: "wordbook",
    title: TITLE,
    items: [
      { uid: "u1", prompt: "apple", answer: "りんご" },
      { uid: "u2", prompt: "book", answer: "本" },
    ],
  },
});
check("番号なし教材を取り込める", imported.status === 200, JSON.stringify(imported).slice(0, 200));
const fetched = await teacher.call("GET", `/api/books/${BOOK_ID}`);
check(
  "API の項目は no=null と uid を返す",
  fetched.data?.book?.items?.length === 2 && fetched.data.book.items.every((it) => it.no === null && typeof it.uid === "string"),
  JSON.stringify(fetched.data?.book?.items),
);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
const page = await ctx.newPage();
page.on("dialog", (d) => d.accept());
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const syncs = [];
page.on("response", async (r) => {
  if (r.url().includes("/api/sync")) syncs.push({ status: r.status(), body: await r.text().catch(() => "") });
});

await page.goto(BASE + "/login");
await page.waitForSelector('input[type="email"]');
await page.locator('input[type="email"]').first().fill("demo.student@example.com");
const resP = page.waitForResponse((r) => r.url().includes("/api/auth/email/start"));
await page.locator("#send-code").click();
const code = (await (await resP).json()).data.devCode;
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
await dismissNotices(page);

// 教材を開く。Number を持たないので「番号で指定」は出さず、候補は2項目
await page.locator(".book-subject-card", { hasText: "英単語" }).first().click();
await page.locator(".book-row", { hasText: TITLE }).click();
await page.waitForSelector(".setup-page");
check("番号なし教材では番号範囲の入力欄を出さない", (await page.locator(".number-range").count()) === 0);
check("候補数は2項目", (await page.locator(".setup-card-count").innerText()).includes("候補 2項目"), await page.locator(".setup-card-count").innerText());

await page.getByRole("button", { name: "5問", exact: true }).click();
await page.getByRole("button", { name: "選択式", exact: true }).click();
await page.locator("button", { hasText: /をはじめる/ }).last().click();
await page.waitForSelector(".prompt");
for (let i = 0; i < 5; i++) {
  await page.waitForTimeout(1350);
  await page.keyboard.press("1");
  await page.waitForSelector(".verdict");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
}
await page.waitForSelector(".result-page, .result-wrong, .wrong-list, .result-shell", { timeout: 5000 }).catch(() => undefined);
await page.waitForTimeout(1500);

const local = await page.evaluate(() => {
  const raw = JSON.parse(localStorage.getItem("tps:v1") ?? "{}");
  return { keys: Object.keys(raw.progress ?? {}), queue: (raw.queue ?? []).length };
});
check(
  "端末の進捗キーは uid ごとに分かれる（null に潰れない）",
  local.keys.length > 0 && local.keys.every((k) => /^uid-round9\|(u1|u2)\|fwd$/.test(k)),
  JSON.stringify(local.keys),
);
check("未送信キューが空になる", local.queue === 0, String(local.queue));
check(
  "同期がすべて 200 で通る",
  syncs.length > 0 && syncs.every((s) => s.status === 200),
  JSON.stringify(syncs),
);

const wrongTexts = await page.locator(".wrong-no").allInnerTexts();
check("間違えた一覧の番号に NaN を出さない", wrongTexts.every((t) => t !== "NaN"), JSON.stringify(wrongTexts));

const server = await page.evaluate(async () => {
  const r = await fetch("/api/progress");
  const j = await r.json();
  return (j.data?.entries ?? []).map((e) => ({ bookId: e.bookId, itemId: e.itemId }));
});
const mine = server.filter((e) => e.bookId === BOOK_ID);
check(
  "サーバの進捗も uid ごとに保存される",
  mine.length > 0 && mine.every((e) => e.itemId === "u1" || e.itemId === "u2"),
  JSON.stringify(mine),
);

await page.reload({ waitUntil: "networkidle" });
const afterReload = await page.evaluate(async () => {
  const r = await fetch("/api/progress");
  const j = await r.json();
  return (j.data?.entries ?? []).filter((e) => e.bookId === "uid-round9").length;
});
check("再読み込み後もサーバの進捗が残る", afterReload > 0, String(afterReload));
check("画面エラーなし", errors.length === 0, JSON.stringify(errors));

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
