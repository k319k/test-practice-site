// 本番を読み取り専用でブラウザ実測する（XSS・CSP・描画・横溢れ・サイズ）
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "https://test-practice-site.k319-k319-k319-k319.workers.dev";
const out = { BASE, steps: [], alerts: [], consoleErrors: [], cspViolations: [], pageErrors: [] };
const rec = (k, v) => { out.steps.push({ k, v }); console.log(k, JSON.stringify(v)); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ja-JP" });
const page = await ctx.newPage();

page.on("dialog", async (d) => { out.alerts.push({ type: d.type(), msg: d.message() }); await d.dismiss(); });
page.on("console", (m) => {
  const t = m.text();
  if (m.type() === "error") out.consoleErrors.push(t);
  if (/Content Security Policy/i.test(t)) out.cspViolations.push(t);
});
page.on("pageerror", (e) => out.pageErrors.push(e.message));

const t0 = Date.now();
await page.goto(BASE, { waitUntil: "networkidle" });
rec("load_ms", Date.now() - t0);
rec("title", await page.title());
rec("h1", await page.locator("h1").first().innerText().catch(() => null));
rec("bookRows", await page.locator(".book-row").count());

// レスポンスサイズを全部記録
const sizes = [];
page.on("response", async (r) => {
  try {
    const b = await r.body();
    sizes.push({ url: r.url().replace(BASE, ""), status: r.status(), bytes: b.length, ct: r.headers()["content-type"] });
  } catch {}
});

// XSS: DB のタイトル <img src=x onerror> が DOM に要素として入っていないか
const xss = await page.evaluate(() => {
  const img = [...document.querySelectorAll("img")].map((i) => i.getAttribute("src"));
  const scripts = document.querySelectorAll("script:not([src])").length;
  return {
    windowX: typeof window.__xss,
    imgSrcs: img,
    inlineScripts: scripts,
    bodyHasPayloadText: document.body.innerText.includes("<img src=x onerror"),
    titleInText: [...document.querySelectorAll(".book-row .name")].map((e) => e.textContent).filter((t) => t.includes("<img")),
    // 実際に挿入された要素数（onerror 付き img）
    onerrorImgs: document.querySelectorAll('img[onerror]').length,
  };
});
rec("xss_dom", xss);

// 通知（DB 由来）の描画
const notice = await page.evaluate(() => {
  const hosts = [...document.querySelectorAll(".notice, .resume, section")].map((s) => s.innerText).join("\n");
  return { hasPayloadAsText: hosts.includes("<img src=x onerror=alert(1)>"), sample: hosts.slice(0, 300) };
});
rec("notice_text", notice);

// CSP: インライン script が実行されていないこと（html に inline script があるか）
const html = await (await fetch(BASE + "/")).text();
rec("html_has_inline_script", /<script(?![^>]*src=)[^>]*>/.test(html));
rec("html_len", html.length);

// 教材一覧の該当行を開いても実行されないこと
const xssRow = page.locator(".book-row", { hasText: "<img src=x onerror=alert(1)>" }).first();
if (await xssRow.count()) {
  await xssRow.click();
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => ({
    onerrorImgs: document.querySelectorAll("img[onerror]").length,
    text: document.body.innerText.includes("<img src=x onerror=alert(1)>"),
    h1: document.querySelector("main h1")?.textContent ?? null,
  }));
  rec("xss_after_open_book", after);
} else rec("xss_after_open_book", "row not found");

// 横溢れ（390）
for (const w of [390, 320]) {
  await page.setViewportSize({ width: w, height: 844 });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  const ov = await page.evaluate(() => ({ docW: document.documentElement.scrollWidth, inner: innerWidth }));
  rec(`overflow_${w}`, ov);
}

rec("response_sizes", sizes.sort((a, b) => b.bytes - a.bytes).slice(0, 15));
rec("max_response", sizes.reduce((m, s) => (s.bytes > m.bytes ? s : m), sizes[0] ?? { bytes: 0 }));
rec("alerts", out.alerts);
rec("csp_violations", out.cspViolations);
rec("console_errors", out.consoleErrors.slice(0, 20));
rec("page_errors", out.pageErrors);

await browser.close();
writeFileSync("/tmp/opencode/audit/browser.json", JSON.stringify(out, null, 2));
