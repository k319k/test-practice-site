import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "apps-script/Code.gs"), "utf8");

interface FetchCall {
  url: string;
  options: { method?: string; headers?: Record<string, string>; payload?: string };
}

function loadGas(
  scriptProps: Record<string, string>,
  respond: (url: string) => { code: number; body: string; headers?: Record<string, string> },
  opts: { activeEmail?: string; effectiveEmail?: string } = {},
) {
  const props = new Map<string, string>(Object.entries(scriptProps));
  const fetches: FetchCall[] = [];
  let activeEmail = opts.activeEmail ?? "student@cgedu.cabinet-cbc.ed.jp";
  const effectiveEmail = opts.effectiveEmail ?? activeEmail;
  const sandbox: Record<string, unknown> = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key: string) => props.get(key) ?? null,
        setProperty: (key: string, value: string) => void props.set(key, value),
        deleteProperty: (key: string) => void props.delete(key),
      }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      computeDigest: (_alg: string, text: string) => Array.from(createHash("sha256").update(text).digest()).map((b) => (b > 127 ? b - 256 : b)),
    },
    UrlFetchApp: {
      fetch: (url: string, options: FetchCall["options"]) => {
        fetches.push({ url, options });
        const r = respond(url);
        return {
          getResponseCode: () => r.code,
          getContentText: () => r.body,
          getAllHeaders: () => r.headers ?? {},
        };
      },
    },
    HtmlService: {
      createTemplateFromFile: () => {
        const template: { appHtml?: string; evaluate?: () => { setTitle: (title: string) => { title: string; html: string } } } = {};
        template.evaluate = () => ({ setTitle: (title: string) => ({ title, html: template.appHtml ?? "" }) });
        return template;
      },
    },
    ScriptApp: { getIdentityToken: () => "id-token-xyz" },
    Session: {
      getActiveUser: () => ({ getEmail: () => activeEmail }),
      getEffectiveUser: () => ({ getEmail: () => effectiveEmail }),
    },
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return { sandbox, fetches, props, setActiveEmail: (value: string) => { activeEmail = value; } };
}

const call = (sandbox: Record<string, unknown>, name: string, ...args: unknown[]) =>
  (sandbox[name] as (...a: unknown[]) => unknown)(...args);

describe("GAS Code.gs（V8 に URL が無い環境）", () => {
  it("URL などの Web API を使わずに APP_URL を読める", () => {
    const { sandbox } = loadGas({ APP_URL: "https://inkstudy.app/" }, () => ({ code: 200, body: "" }));
    expect(sandbox.URL).toBeUndefined();
    expect(call(sandbox, "getAppUrl")).toBe("https://inkstudy.app/");
    const { sandbox: s2 } = loadGas({ APP_URL: "https://inkstudy.app" }, () => ({ code: 200, body: "" }));
    expect(call(s2, "getAppUrl")).toBe("https://inkstudy.app/");
    const { sandbox: s3 } = loadGas({ APP_URL: "https://INKSTUDY.APP/" }, () => ({ code: 200, body: "" }));
    expect(call(s3, "getAppUrl")).toBe("https://inkstudy.app/");
    const { sandbox: s4 } = loadGas({ APP_URL: ' "https://inkstudy.app/" ' }, () => ({ code: 200, body: "" }));
    expect(call(s4, "getAppUrl")).toBe("https://inkstudy.app/");
    const { sandbox: s5 } = loadGas({ APP_URL: "\u3000inkstudy.app\u200b " }, () => ({ code: 200, body: "" }));
    expect(call(s5, "getAppUrl")).toBe("https://inkstudy.app/");
    const { sandbox: s6 } = loadGas({ APP_URL: "https://inkstudy.app/some/path" }, () => ({ code: 200, body: "" }));
    expect(call(s6, "getAppUrl")).toBe("https://inkstudy.app/");
  });

  it("未設定・不正な APP_URL は本番URLにフォールバックする", () => {
    for (const value of [undefined, "", "http://inkstudy.app/", "https://inkstudy.app/sub/", "https://inkstudy.app/?a=1", "https://inkstudy.app/#x", "https://u:p@inkstudy.app/", "not a url"]) {
      const { sandbox } = loadGas(value === undefined ? {} : { APP_URL: value }, () => ({ code: 200, body: "" }));
      expect(call(sandbox, "getAppUrl"), String(value)).toBe("https://inkstudy.app/");
    }
  });

  it("doGet が画面と資産をサーバー側で取得してインライン化する", () => {
    const html = [
      '<!doctype html><html><head>',
      '<link rel="stylesheet" crossorigin href="/gas-app/assets/style.css">',
      '<link rel="icon" href="/favicon.ico">',
      '</head><body><div id="root"></div>',
      '<script type="module" crossorigin src="/gas-app/assets/index.js"></script>',
      '<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/v123" integrity="sha512-abc" data-cf-beacon=\'{"token":"x"}\'></script>',
      "</body></html>",
    ].join("");
    const { sandbox, fetches } = loadGas({ APP_URL: "https://inkstudy.app/" }, (url) => {
      if (url.endsWith("/gas-app/index.html")) return { code: 200, body: html };
      if (url.endsWith("/gas-app/assets/style.css")) return { code: 200, body: "body{color:red}" };
      if (url.endsWith("/gas-app/assets/index.js")) return { code: 200, body: 'console.log("ok")' };
      return { code: 404, body: "" };
    });
    const page = call(sandbox, "doGet") as { title: string; html: string };
    expect(page.title).toBe("テスト等練習サイト");
    expect(page.html).toContain("<style>body{color:red}</style>");
    expect(page.html).toContain('<script type="module">console.log("ok")</script>');
    expect(page.html).not.toContain("src=");
    expect(page.html).not.toContain("favicon");
    expect(page.html).not.toContain("cloudflareinsights");
    expect(page.html).not.toContain("data-cf-beacon");
    expect(fetches.map((f) => f.url)).toEqual([
      "https://inkstudy.app/gas-app/index.html",
      "https://inkstudy.app/gas-app/assets/style.css",
      "https://inkstudy.app/gas-app/assets/index.js",
    ]);
  });

  it("APP_URL と違う配信元の資産は取得も読み込みもせずタグを外す", () => {
    const html = [
      '<link rel="stylesheet" href="https://cdn.example/ext.css">',
      '<link rel="stylesheet" href="/gas-app/assets/style.css">',
      '<script type="module" src="https://evil.example/x.js"></script>',
      '<script src="//cdn.example/proto.js"></script>',
      '<script src="data:text/javascript,alert(1)"></script>',
      '<script type="module" src="/gas-app/assets/index.js"></script>',
    ].join("");
    const { sandbox, fetches } = loadGas({ APP_URL: "https://inkstudy.app/" }, (url) => {
      if (url.endsWith("/gas-app/assets/style.css")) return { code: 200, body: "body{color:red}" };
      if (url.endsWith("/gas-app/assets/index.js")) return { code: 200, body: 'console.log("ok")' };
      return { code: 404, body: "" };
    });
    const out = call(sandbox, "inlineAssets", html, "https://inkstudy.app/") as string;
    expect(out).toContain("<style>body{color:red}</style>");
    expect(out).toContain('<script type="module">console.log("ok")</script>');
    expect(out).not.toContain("cdn.example");
    expect(out).not.toContain("evil.example");
    expect(out).not.toContain("alert(1)");
    expect(fetches.map((f) => f.url)).toEqual([
      "https://inkstudy.app/gas-app/assets/style.css",
      "https://inkstudy.app/gas-app/assets/index.js",
    ]);
  });

  it("call は /api/ 配下だけを同じ配信元へ中継する", () => {
    const { sandbox, fetches } = loadGas({ APP_URL: "https://inkstudy.app/" }, () => ({ code: 200, body: '{"ok":true}' }));
    const result = call(sandbox, "call", "/api/health", { method: "GET", body: null, headers: {} });
    expect(result).toEqual({ status: 200, body: '{"ok":true}' });
    expect(fetches[0]).toEqual({
      url: "https://inkstudy.app/api/health",
      options: { method: "get", headers: { Accept: "application/json" }, muteHttpExceptions: true, followRedirects: false },
    });
  });

  it("不正なパス・メソッド・本文は中継しない", () => {
    const { sandbox, fetches } = loadGas({ APP_URL: "https://inkstudy.app/" }, () => ({ code: 200, body: "{}" }));
    for (const path of ["/other", "//evil.example/api/x", "/api/../other", "/api/x#frag", "/api/a\\b", "https://evil.example/api/x"]) {
      expect(() => call(sandbox, "call", path, { method: "GET", body: null }), path).toThrow("中継できないAPIパス");
    }
    expect(() => call(sandbox, "call", "/api/x", { method: "PATCH", body: null })).toThrow("中継できないHTTPメソッド");
    expect(() => call(sandbox, "call", "/api/x", { method: "GET", body: "{}" })).toThrow("GETリクエストに本文");
    expect(fetches).toHaveLength(0);
  });

  it("Cookie は利用者の学校メールごとに分けてスクリプトプロパティへ保存する", () => {
    const { sandbox, fetches, props, setActiveEmail } = loadGas({ APP_URL: "https://inkstudy.app/" }, (url) => {
      if (url.endsWith("/api/auth/school")) {
        return {
          code: 200,
          body: '{"ok":true}',
          headers: { "Set-Cookie": "__Host-tps_session=abc123; Path=/; Secure; HttpOnly, __Host-tps_csrf=csrf456; Path=/; Secure" },
        };
      }
      return { code: 200, body: '{"ok":true}' };
    });
    call(sandbox, "call", "/api/auth/school", { method: "POST", body: "{}", headers: {} });
    expect(fetches[0].options.headers?.Authorization).toBe("Bearer id-token-xyz");
    const prefix = (email: string) => `u:${createHash("sha256").update(email).digest("hex")}:`;
    const student = prefix("student@cgedu.cabinet-cbc.ed.jp");
    expect(props.get(student + "cookie:__Host-tps_session")).toBe("abc123");
    expect(props.get(student + "cookie:__Host-tps_csrf")).toBe("csrf456");
    // 旧バージョンが使っていた共有キーには書かない
    expect(props.get("cookie:__Host-tps_session")).toBeUndefined();

    call(sandbox, "call", "/api/bootstrap", { method: "POST", body: "{}", headers: { "X-CSRF": "csrf456" } });
    expect(fetches[1].options.headers?.Authorization).toBeUndefined();
    expect(fetches[1].options.headers?.Cookie).toBe("__Host-tps_session=abc123; __Host-tps_csrf=csrf456");
    expect(fetches[1].options.headers?.["X-CSRF"]).toBe("csrf456");

    // 別の利用者には前の人の Cookie を送らない
    setActiveEmail("other@cgedu.cabinet-cbc.ed.jp");
    call(sandbox, "call", "/api/bootstrap", { method: "POST", body: "{}", headers: {} });
    expect(fetches[2].options.headers?.Cookie).toBeUndefined();
  });

  it("BRIDGE_SECRET があるときは IDトークンの代わりに学校メールを共有秘密付きで送る", () => {
    const { sandbox, fetches } = loadGas(
      { APP_URL: "https://inkstudy.app/", BRIDGE_SECRET: "shared-secret-xyz" },
      () => ({ code: 200, body: '{"ok":true}' }),
      { activeEmail: "student@cgedu.cabinet-cbc.ed.jp", effectiveEmail: "owner@cgedu.cabinet-cbc.ed.jp" },
    );
    call(sandbox, "call", "/api/auth/school", { method: "POST", body: "{}", headers: {} });
    expect(fetches[0].url).toBe("https://inkstudy.app/api/auth/gas");
    expect(fetches[0].options.headers?.["X-GAS-Secret"]).toBe("shared-secret-xyz");
    expect(fetches[0].options.headers?.Authorization).toBeUndefined();
    expect(fetches[0].options.payload).toBe(JSON.stringify({ email: "student@cgedu.cabinet-cbc.ed.jp" }));
    expect(fetches[0].options.headers?.["Content-Type"]).toBe("application/json");
  });

  it("実行ユーザーが所有者のデプロイで BRIDGE_SECRET が無いときは、所有者のIDトークンでログインさせない", () => {
    const { sandbox, fetches } = loadGas(
      { APP_URL: "https://inkstudy.app/" },
      () => ({ code: 200, body: '{"ok":true}' }),
      { activeEmail: "student@cgedu.cabinet-cbc.ed.jp", effectiveEmail: "owner@cgedu.cabinet-cbc.ed.jp" },
    );
    expect(() => call(sandbox, "call", "/api/auth/school", { method: "POST", body: "{}", headers: {} })).toThrow("BRIDGE_SECRET");
    expect(fetches).toHaveLength(0);
  });

  it("BRIDGE_SECRET があっても学校メールを取得できないときはログインを中止する", () => {
    const { sandbox, fetches } = loadGas(
      { APP_URL: "https://inkstudy.app/", BRIDGE_SECRET: "shared-secret-xyz" },
      () => ({ code: 200, body: '{"ok":true}' }),
      { activeEmail: "", effectiveEmail: "owner@cgedu.cabinet-cbc.ed.jp" },
    );
    expect(() => call(sandbox, "call", "/api/auth/school", { method: "POST", body: "{}", headers: {} })).toThrow("メールアドレスを取得できません");
    expect(fetches).toHaveLength(0);
  });
});

describe("Apps Script マニフェスト", () => {
  const manifest = JSON.parse(readFileSync(resolve(process.cwd(), "apps-script/appsscript.json"), "utf8")) as {
    runtimeVersion?: string;
    webapp?: { executeAs?: string; access?: string };
    oauthScopes?: string[];
  };

  it("IDトークン取得に必要な openid と email、外部通信のスコープを明示する", () => {
    expect(manifest.oauthScopes).toContain("openid");
    expect(manifest.oauthScopes).toContain("https://www.googleapis.com/auth/userinfo.email");
    expect(manifest.oauthScopes).toContain("https://www.googleapis.com/auth/script.external_request");
  });

  it("スクリプト所有者として実行し、ドメイン内に限定する（利用者に同意画面を出さない）", () => {
    expect(manifest.runtimeVersion).toBe("V8");
    expect(manifest.webapp).toEqual({ executeAs: "USER_DEPLOYING", access: "DOMAIN" });
  });
});
