import { describe, expect, it } from "vitest";
import { browserName, deviceNameFromUA, isChromebook, osName } from "../worker/device";

/**
 * 設計書 10.4: 端末の一覧。UA の生文字列をそのまま出すと読めないので、
 * 「Chrome / macOS」のような短い名前にする。
 */

describe("端末名（10.4）", () => {
  it("学校の Chromebook は Chromebook と出す", () => {
    const ua =
      "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    expect(isChromebook(ua)).toBe(true);
    expect(deviceNameFromUA(ua)).toBe("Chrome / Chromebook");
  });

  it("Windows の Chrome", () => {
    const ua =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    expect(deviceNameFromUA(ua)).toBe("Chrome / Windows");
  });

  it("iPhone の Safari", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    expect(deviceNameFromUA(ua)).toBe("Safari / iPhone");
  });

  it("Edge は Chrome と区別する", () => {
    const ua =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0";
    expect(browserName(ua)).toBe("Edge");
  });

  it("UA が無ければ「端末」", () => {
    expect(deviceNameFromUA(null)).toBe("端末");
    expect(deviceNameFromUA("")).toBe("端末");
  });

  it("覚えのない UA は40文字まで", () => {
    const ua = "x".repeat(200);
    expect(osName(ua)).toBe("");
    expect(browserName(ua)).toBe("");
    expect(deviceNameFromUA(ua).length).toBe(40);
  });

  it("既に短い表示名ならそのまま返す（二重変換しない）", () => {
    expect(deviceNameFromUA("Chrome / macOS")).toBe("Chrome / macOS");
    expect(deviceNameFromUA("Chromebook")).toBe("Chromebook");
  });
});
