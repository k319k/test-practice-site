// PWA（マニフェスト・Service Worker・オフライン起動・API非キャッシュ）の画面テスト。
// 本番ビルドに対して実行する（開発サーバーは Service Worker を登録しない）。
// 使い方: npm run build && npx vite preview --port 5181 を起動し、BASE=http://localhost:5181 node tests/pwa-offline.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:5181";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};

// ── マニフェスト ──
const manRes = await fetch(BASE + "/manifest.webmanifest");
const man = await manRes.json();
check("マニフェストが 200 で配信される", manRes.status === 200);
check("マニフェストは standalone・start_url=/", man.display === "standalone" && man.start_url === "/" && man.scope === "/");
check("192/512 のアイコンと maskable がある", man.icons.some((i) => i.sizes === "192x192") && man.icons.some((i) => i.sizes === "512x512") && man.icons.some((i) => i.purpose === "maskable"));
const iconRes = await fetch(BASE + "/icons/icon-512.png");
check("512 アイコンが取得できる", iconRes.status === 200 && (iconRes.headers.get("content-type") ?? "").includes("png"));

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ja-JP" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".book-subject-card");

const sw = await page.evaluate(async () => {
  if (!("serviceWorker" in navigator)) return { ok: false, reason: "no api" };
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((resolve) => setTimeout(() => resolve(null), 15000)),
  ]);
  if (!reg) return { ok: false, reason: "timeout" };
  return { ok: true, scope: reg.scope, active: reg.active?.state ?? null };
});
check("Service Worker が登録され active になる", sw.ok && sw.active === "activated", JSON.stringify(sw));
check("Service Worker のスコープは /", sw.ok && sw.scope === BASE + "/", String(sw.scope));

// 再読み込みで制御下に入る
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".book-subject-card");
const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
check("再読み込み後は Service Worker が画面を制御する", controlled);

const cacheInfo = await page.evaluate(async () => {
  const keys = await caches.keys();
  let root = false;
  let api = 0;
  let assets = 0;
  for (const key of keys) {
    const c = await caches.open(key);
    for (const req of await c.keys()) {
      const u = new URL(req.url);
      if (u.pathname === "/") root = true;
      if (u.pathname.startsWith("/api/")) api++;
      if (u.pathname.startsWith("/assets/")) assets++;
    }
  }
  return { keys, root, api, assets };
});
check("tps- のキャッシュが作られる", cacheInfo.keys.some((k) => k.startsWith("tps-static-")) && cacheInfo.keys.some((k) => k.startsWith("tps-pages-")), JSON.stringify(cacheInfo.keys));
check("ホームの HTML がキャッシュされる", cacheInfo.root);
check("ビルド済みアセットがキャッシュされる", cacheInfo.assets > 0, String(cacheInfo.assets));
check("API 応答はキャッシュしない", cacheInfo.api === 0, String(cacheInfo.api));

// ── オフラインで画面を開き直す ──
await ctx.setOffline(true);
await page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
await page.waitForSelector(".book-subject-card", { timeout: 10000 }).catch(() => {});
check("オフラインでもホーム画面が開く", (await page.locator(".book-subject-card").count()) >= 1);
check("オフラインの案内が表示される", (await page.locator("body").innerText()).includes("オフラインです"));
const offTitle = await page.title();
check("オフラインでもページタイトルが出る", offTitle.includes("テスト等練習"), offTitle);

await page.goto(BASE + "/devices", { waitUntil: "domcontentloaded" }).catch(() => {});
await page.waitForTimeout(800);
check("オフラインでも端末画面の入口が出る", /この端末の記録|ログインすると/.test(await page.locator("body").innerText()));

await ctx.setOffline(false);
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".book-subject-card");
check("オンラインに戻ると通常表示になる", !(await page.locator("body").innerText()).includes("オフラインです"));
check("JS のページエラー0", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
