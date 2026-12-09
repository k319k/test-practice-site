import { beforeAll, describe, expect, it } from "vitest";
import { verifyGoogleIdToken } from "../worker/index";

/**
 * 設計書 13.3 T-S2: 期限切れ・別ドメイン・署名不正のIDトークンをすべて拒否する。
 * 本物のGoogleの鍵は使わず、テスト用のRSA鍵で「正しい署名」と「壊れた署名」を作る。
 */

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlJson = (o: unknown) => b64url(enc.encode(JSON.stringify(o)));

let privateKey: CryptoKey;
let jwk: JsonWebKey & { kid: string };
const CLIENT_ID = "test-client.apps.googleusercontent.com";
const SCHOOL = "cgedu.cabinet-cbc.ed.jp";

// fetch を差し替えて、Google の JWKS の代わりにテスト用の鍵を返す
beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  privateKey = pair.privateKey;
  const exported = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  jwk = { ...exported, kid: "test-kid" };
  globalThis.fetch = (async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { "content-type": "application/json" } })) as typeof fetch;
});

async function makeToken(payload: Record<string, unknown>, opts: { kid?: string; tamper?: boolean } = {}) {
  const header = b64urlJson({ alg: "RS256", kid: opts.kid ?? "test-kid", typ: "JWT" });
  const body = b64urlJson(payload);
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, privateKey, enc.encode(`${header}.${body}`)),
  );
  if (opts.tamper) sig[0] ^= 0xff;
  return `${header}.${body}.${b64url(sig)}`;
}

const now = Math.floor(Date.now() / 1000);
const good = {
  sub: "google-sub-1",
  email: "student@cgedu.cabinet-cbc.ed.jp",
  hd: SCHOOL,
  aud: CLIENT_ID,
  iss: "https://accounts.google.com",
  iat: now - 30,
  exp: now + 3600,
};

const opts = () => ({ clientId: CLIENT_ID, jwksUrl: "https://example.test/jwks", allowedDomain: SCHOOL, now: Date.now() });

describe("学校アカウントのIDトークン検証（T-S2）", () => {
  it("正しいトークンは通る", async () => {
    const claims = await verifyGoogleIdToken(await makeToken(good), opts());
    expect(claims.sub).toBe("google-sub-1");
  });

  it("署名を1バイトでも壊すと拒否する", async () => {
    await expect(verifyGoogleIdToken(await makeToken(good, { tamper: true }), opts())).rejects.toThrow(/署名/);
  });

  it("未知の署名鍵（kid）は拒否する", async () => {
    await expect(verifyGoogleIdToken(await makeToken(good, { kid: "other" }), opts())).rejects.toThrow(/署名鍵/);
  });

  it("期限切れは拒否する", async () => {
    await expect(verifyGoogleIdToken(await makeToken({ ...good, exp: now - 60 }), opts())).rejects.toThrow(/期限/);
  });

  it("別ドメイン（hd）は拒否する", async () => {
    await expect(verifyGoogleIdToken(await makeToken({ ...good, hd: "evil.example" }), opts())).rejects.toThrow(/学校ドメイン/);
  });

  it("aud が違うと拒否する", async () => {
    await expect(verifyGoogleIdToken(await makeToken({ ...good, aud: "other-client" }), opts())).rejects.toThrow(/aud/);
  });

  it("iss が違うと拒否する", async () => {
    await expect(verifyGoogleIdToken(await makeToken({ ...good, iss: "https://evil.example" }), opts())).rejects.toThrow(/iss/);
  });

  it("未来すぎる iat は拒否する", async () => {
    await expect(verifyGoogleIdToken(await makeToken({ ...good, iat: now + 3600 }), opts())).rejects.toThrow(/発行時刻/);
  });

  it("sub が無いと拒否する", async () => {
    const { sub: _sub, ...noSub } = good;
    await expect(verifyGoogleIdToken(await makeToken(noSub), opts())).rejects.toThrow(/sub/);
  });

  it("トークンの形が違うと拒否する", async () => {
    await expect(verifyGoogleIdToken("not-a-token", opts())).rejects.toThrow(/形/);
  });
});
