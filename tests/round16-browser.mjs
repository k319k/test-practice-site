// 第93回: 漢字デフォルト・公共の表示分け・教材一覧の検索とタグ付けの回帰テスト
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright";

const BASE = process.env.BASE || "http://localhost:5180";
let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log(`PASS ${name}`);
  else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? " :: " + detail : ""}`);
  }
}

// 公共（旧取り込みで subject='my'）をローカル D1 に置いて、画面での扱いを確かめる
const dir = path.resolve(".void/v3/d1/miniflare-D1DatabaseObject");
const dbFile = fs.readdirSync(dir).find((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
const db = new DatabaseSync(path.join(dir, dbFile));
db.prepare("DELETE FROM items WHERE book_id = 't-koukyou'").run();
db.prepare("DELETE FROM books WHERE id = 't-koukyou'").run();
db.prepare("INSERT INTO books (id, subject, kind, title, version, scope, item_count) VALUES ('t-koukyou','my','drill','公共 問題と用語集',1,'school',1)").run();
db.prepare("INSERT INTO items (id, book_id, no, prompt, answer) VALUES ('t-koukyou:1','t-koukyou',1,'問題','答え')").run();

const browser = await chromium.launch();
let errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));

  const login = async () => {
    await page.goto(BASE + "/login");
    await page.waitForSelector('input[type="email"]');
    await page.locator('input[type="email"]').first().fill("demo.student@example.com");
    const codePromise = page.waitForResponse((r) => r.url().includes("/api/auth/email/start") && r.request().method() === "POST");
    await page.locator("#send-code").click();
    const devCode = (await (await codePromise).json()).data?.devCode;
    if (!devCode) throw new Error("devCode がありません");
    await page.waitForSelector(".code-input");
    await page.locator(".code-input").fill(devCode);
    await page.locator("#login-submit").click();
    await page.waitForTimeout(900);
    try {
      await page.waitForSelector("#consent", { timeout: 2000 });
      await page.locator("#consent-terms").click();
      const no = page.locator('button.radio-card[data-value="no"]');
      if (await no.count()) await no.click();
      await page.locator("#consent-accept").click();
    } catch {
      /* 同意済み */
    }
    await page.waitForTimeout(700);
    if (await page.locator(".notice-popup .btn").count()) await page.locator(".notice-popup .btn").click();
    await page.waitForTimeout(400);
  };
  await login();

  // 漢字のデフォルトが①ではなく冬休み明け
  const kanjiSub = await page.locator(".subject-tile.tone-kanji .subject-sub").innerText();
  check("漢字タイルは冬休み明けを先頭にする", kanjiSub.includes("冬休み明け") && !kanjiSub.includes("①"), kanjiSub);
  const otherSub = await page.locator(".subject-tile.tone-other .subject-sub").innerText();
  check("公共は「その他」タイルに出る", otherSub.includes("公共"), otherSub);
  const mySub = await page.locator(".subject-tile.tone-my .subject-sub").innerText();
  check("公共は自作テストのタイルに出ない", !mySub.includes("公共"), mySub);
  const shelfTitles = await page.locator(".book-subject-card").allInnerTexts();
  check("教材の棚に「その他」の教科カードがある", shelfTitles.some((t) => t.includes("その他")), JSON.stringify(shelfTitles));

  // 漢字の教材一覧の先頭も冬休み明け
  await page.locator(".book-subject-card", { hasText: "漢字" }).click();
  const firstRow = await page.locator(".book-list.shelf .book-row .name").first().innerText();
  check("漢字の教材一覧の先頭は冬休み明け", firstRow.includes("冬休み明け"), firstRow);

  // 教材一覧画面へ
  await page.goto(BASE + "/books");
  await page.waitForSelector(".books-page");
  check("教材一覧画面が開く", (await page.locator(".books-page h2").innerText()).includes("教材一覧"));
  const titles = await page.locator(".books-card .name").allInnerTexts();
  check("教材一覧に公共が載る", titles.some((t) => t.includes("公共")), JSON.stringify(titles.slice(0, 5)));

  // 検索（問題文・タイトル）
  const search = page.locator('.books-search input[type="search"]');
  await search.fill("公共");
  await page.waitForTimeout(150);
  let names = await page.locator(".books-card .name").allInnerTexts();
  check("検索で公共だけに絞り込める", names.length === 1 && names[0].includes("公共"), JSON.stringify(names));
  await search.fill("冬休み");
  await page.waitForTimeout(150);
  names = await page.locator(".books-card .name").allInnerTexts();
  check("検索で冬休み明けの教材が出る", names.some((n) => n.includes("冬休み明け")), JSON.stringify(names.slice(0, 5)));
  await search.fill("");

  // タグ付けと保存
  const card = page.locator(".books-card", { hasText: "公共 問題と用語集" });
  await card.locator(".books-tag-add").click();
  await card.locator(".books-tag-form input").fill("#定期テスト");
  await card.locator(".books-tag-form button[type=submit]").click();
  await page.waitForTimeout(150);
  const tags = await card.locator(".books-tag").allInnerTexts();
  check("教材にタグを付けられる", tags.some((t) => t.includes("定期テスト")) && !tags.some((t) => t.includes("#")), JSON.stringify(tags));

  await page.reload();
  await page.waitForSelector(".books-page");
  const card2 = page.locator(".books-card", { hasText: "公共 問題と用語集" });
  const tags2 = await card2.locator(".books-tag").allInnerTexts();
  check("タグは再読み込み後も残る", tags2.some((t) => t.includes("定期テスト")), JSON.stringify(tags2));

  // タグで絞り込み・タグ検索
  await page.locator(".books-tag-chip", { hasText: "定期テスト" }).click();
  await page.waitForTimeout(150);
  names = await page.locator(".books-card .name").allInnerTexts();
  check("タグで絞り込める", names.length === 1 && names[0].includes("公共"), JSON.stringify(names));
  await page.locator(".books-tag-chip", { hasText: "定期テスト" }).click();
  await page.locator('.books-search input[type="search"]').fill("定期テスト");
  await page.waitForTimeout(150);
  names = await page.locator(".books-card .name").allInnerTexts();
  check("タグ名でも検索できる", names.some((n) => n.includes("公共")), JSON.stringify(names));

  // タグを外す
  await page.locator('.books-search input[type="search"]').fill("");
  await page.waitForTimeout(100);
  await page.locator(".books-card", { hasText: "公共 問題と用語集" }).locator(".books-tag-x").first().click();
  await page.waitForTimeout(150);
  const tags3 = await page.locator(".books-card", { hasText: "公共 問題と用語集" }).locator(".books-tag").count();
  check("タグを外せる", tags3 === 0, String(tags3));

  check("画面エラーなし", errors.length === 0, JSON.stringify(errors));
} finally {
  await browser.close();
  db.prepare("DELETE FROM items WHERE book_id = 't-koukyou'").run();
  db.prepare("DELETE FROM books WHERE id = 't-koukyou'").run();
  db.close();
}

console.log(failures === 0 ? "ALL PASS" : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
