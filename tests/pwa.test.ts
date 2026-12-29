import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

function pngSize(rel: string): { width: number; height: number } {
  const buf = readFileSync(resolve(root, rel));
  // PNG の先頭8バイトは署名、その後の IHDR チャンクに幅・高さが入る
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe("PWA", () => {
  const manifest = JSON.parse(read("public/manifest.webmanifest")) as {
    name: string;
    short_name: string;
    start_url: string;
    scope: string;
    display: string;
    theme_color: string;
    background_color: string;
    icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
  };

  it("マニフェストはインストール可能な設定と 192/512 のアイコンを持つ", () => {
    expect(manifest.name).toBe("テスト等練習サイト");
    expect(manifest.short_name.length).toBeGreaterThan(0);
    expect(manifest.start_url).toBe("/");
    expect(manifest.scope).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    const anyIcons = manifest.icons.filter((icon) => (icon.purpose ?? "any") === "any");
    const maskable = manifest.icons.filter((icon) => icon.purpose === "maskable");
    expect(anyIcons.map((icon) => icon.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(maskable.map((icon) => icon.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  });

  it("マニフェストのアイコンは実在し、PNG の寸法が宣言と一致する", () => {
    for (const icon of manifest.icons) {
      const rel = "public" + icon.src;
      expect(existsSync(resolve(root, rel))).toBe(true);
      expect(icon.type).toBe("image/png");
      const [w, h] = icon.sizes.split("x").map(Number);
      expect(pngSize(rel)).toEqual({ width: w, height: h });
    }
    expect(pngSize("public/icons/apple-touch-icon.png")).toEqual({ width: 180, height: 180 });
    expect(pngSize("public/icons/favicon-64.png")).toEqual({ width: 64, height: 64 });
  });

  it("Service Worker は画面とアセットを扱い、API をキャッシュしない", () => {
    const sw = read("public/sw.js");
    expect(sw).toContain('addEventListener("install"');
    expect(sw).toContain('addEventListener("activate"');
    expect(sw).toContain('addEventListener("fetch"');
    expect(sw).toContain('url.pathname.startsWith("/api/")');
    expect(sw).toContain('req.mode === "navigate"');
    expect(sw).toContain("caches.open");
  });

  it("画面の head にマニフェスト・テーマ色・ホーム画面用アイコンがある", () => {
    const head = read("src/lib/pageHead.ts");
    expect(head).toContain('rel: "manifest"');
    expect(head).toContain("/manifest.webmanifest");
    expect(head).toContain('name: "theme-color"');
    expect(head).toContain('rel: "apple-touch-icon"');
    expect(head).toContain('name: "apple-mobile-web-app-capable"');
    expect(read("src/AppPage.tsx")).toContain('navigator.serviceWorker');
    expect(read("src/AppPage.tsx")).toContain('register("/sw.js"');
  });
});
