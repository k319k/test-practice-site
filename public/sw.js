// PWA 用の Service Worker。
// - 画面（HTML）はネットワーク優先。オフライン時はキャッシュした画面、無ければ "/" の画面を返す
// - ビルド済みのアセット（/assets/ のハッシュ付きファイル）はキャッシュ優先
// - /api/ は一切キャッシュしない（学習記録や認証の応答を古いものにしないため）
const VERSION = "2026-12-29-1";
const STATIC_CACHE = `tps-static-${VERSION}`;
const PAGE_CACHE = `tps-pages-${VERSION}`;

const PRECACHE = [
  "/theme.js",
  "/manifest.webmanifest",
  "/robots.txt",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-192.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  "/icons/favicon-64.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      const pageCache = await caches.open(PAGE_CACHE);
      const urls = new Set(PRECACHE);
      try {
        const res = await fetch("/", { cache: "no-store" });
        if (res.ok) {
          const html = await res.clone().text();
          await pageCache.put("/", res.clone());
          for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
            urls.add(match[1]);
          }
          const client = [...urls].find((url) => /\/assets\/pages-client-[^/]+\.js$/.test(url));
          if (client) {
            const jsRes = await fetch(client);
            if (jsRes.ok) {
              const text = await jsRes.text();
              const type = jsRes.headers.get("content-type") || "text/javascript; charset=utf-8";
              await cache.put(client, new Response(text, { headers: { "content-type": type } }));
              for (const match of text.matchAll(/assets\/[A-Za-z0-9._-]+\.(?:js|css)/g)) {
                urls.add("/" + match[0]);
              }
            }
          }
        }
      } catch {
        // インストール時の先読みに失敗しても、実行時のキャッシュで補う
      }
      await Promise.allSettled(
        [...urls].map(async (url) => {
          if (await cache.match(url)) return;
          try {
            const res = await fetch(url);
            if (res.ok) await cache.put(url, res);
          } catch {
            // オフラインインストールでは取得できないものを飛ばす
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("tps-") && key !== STATIC_CACHE && key !== PAGE_CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // API はキャッシュしない（オフライン時の扱いはアプリ本体が持つ）
  if (url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    event.respondWith(networkFirstPage(req));
    return;
  }
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(req));
    return;
  }
  event.respondWith(networkFirstStatic(req));
});

async function networkFirstPage(req) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    const res = await fetch(req);
    if (res && res.ok) await cache.put(req, res.clone());
    return res;
  } catch {
    const cached = (await cache.match(req)) || (await caches.match(req));
    if (cached) return cached;
    const shell = await caches.match("/");
    if (shell) return shell;
    return new Response("オフラインです。通信が戻ってから開き直してください。", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res && res.ok) await cache.put(req, res.clone());
    return res;
  } catch {
    return new Response("", { status: 504, statusText: "Offline" });
  }
}

async function networkFirstStatic(req) {
  const cache = await caches.open(STATIC_CACHE);
  try {
    const res = await fetch(req);
    if (res && res.ok) await cache.put(req, res.clone());
    return res;
  } catch {
    const cached = await cache.match(req);
    if (cached) return cached;
    return new Response("", { status: 504, statusText: "Offline" });
  }
}
