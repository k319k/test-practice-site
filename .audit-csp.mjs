// CSP がインライン script / onerror を止めるかを、本番ページ上で実測する（DOM へ試験挿入するだけ。送信なし）
import { chromium } from "playwright";
const BASE = process.env.BASE ?? "https://test-practice-site.k319-k319-k319-k319.workers.dev";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const violations = [];
page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) violations.push(m.text()); });
const dialogs = [];
page.on("dialog", async (d) => { dialogs.push(d.message()); await d.dismiss(); });
await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(800);

const r = await page.evaluate(async () => {
  window.__xss = 0;
  const payload = '<img src=x onerror="window.__xss=1"><script>window.__xss=2<\/script>';
  const d = document.createElement("div");
  d.innerHTML = payload;
  document.body.appendChild(d);
  await new Promise((r) => setTimeout(r, 1200));
  return {
    xss: window.__xss,
    imgs: document.querySelectorAll('img[onerror]').length,
    injectedScripts: d.querySelectorAll("script").length,
  };
});
console.log(JSON.stringify({ probe: "csp-inline-block", ...r, dialogs, violations: violations.slice(0, 5) }, null, 1));
await browser.close();
