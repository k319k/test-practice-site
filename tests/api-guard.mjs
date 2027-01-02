// API の入口ガード（認証なし・不正 Origin・CSRF・404・health）を確かめる。
// 破壊的な操作やログイン試行はしないので、本番 BASE でも実行できる。
// 使い方: BASE=http://localhost:5180 node tests/api-guard.mjs
const BASE = (process.env.BASE ?? "http://localhost:5180").replace(/\/$/, "");
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};

async function call(method, path, { body, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* HTML など */ }
  return { status: res.status, data, headers: res.headers };
}
const code = (r) => r.data?.error?.code ?? r.data?.code ?? "";

// ── health ──
const h = await call("GET", "/api/health");
check("GET /api/health は 200 で ok:true と冊数を返す", h.status === 200 && h.data?.ok === true && h.data?.data?.ok === true && typeof h.data?.data?.books === "number", JSON.stringify(h.data));
const hh = await fetch(BASE + "/api/health", { method: "HEAD" });
check("HEAD /api/health は 200 で本文なし", hh.status === 200 && (await hh.text()) === "");

// ── 未認証の保護 API は 401 ──
for (const [method, path] of [
  ["POST", "/api/sync"],
  ["GET", "/api/progress"],
  ["DELETE", "/api/progress"],
  ["GET", "/api/exams"],
  ["GET", "/api/my-tests"],
  ["GET", "/api/teacher/daily-activity?date=2027-01-01&grade=3&klass=3-1"],
  ["GET", "/api/analytics/class"],
  ["POST", "/api/export/research"],
  ["GET", "/api/auth/claims"],
  ["POST", "/api/me"],
  ["DELETE", "/api/me"],
]) {
  const r = await call(method, path, { body: method === "POST" ? {} : undefined });
  const denied = (r.status === 401 && code(r) === "auth_required") || (r.status === 403 && code(r) === "csrf");
  check(`未ログインの ${method} ${path.split("?")[0]} は拒否される（401/403 csrf）`, denied, `status=${r.status} code=${code(r)}`);
}

// ── 不正 Origin は 403 bad_origin ──
const evil = { origin: "https://evil.example" };
for (const [method, path] of [
  ["POST", "/api/bootstrap"],
  ["POST", "/api/auth/email/start"],
  ["POST", "/api/auth/email/verify"],
  ["POST", "/api/auth/school"],
  ["POST", "/api/auth/claim/start"],
  ["POST", "/api/auth/logout"],
  ["POST", "/api/sync"],
  ["DELETE", "/api/progress"],
  ["POST", "/api/me"],
  ["POST", "/api/export/research"],
  ["DELETE", "/api/me"],
]) {
  const r = await call(method, path, { headers: evil, body: method === "POST" ? { email: "a@example.com" } : undefined });
  check(`不正 Origin の ${method} ${path} は 403`, r.status === 403 && code(r) === "bad_origin", `status=${r.status} code=${code(r)}`);
}

// ── セッションが無い状態でのログアウト/学校連携 ──
const lo = await call("POST", "/api/auth/logout");
check("未ログインのログアウトは 200（冪等）", lo.status === 200, `status=${lo.status}`);

const gas = await call("POST", "/api/auth/gas", { headers: { "x-gas-secret": "wrong-secret", ...evil }, body: { email: "a@example.com" } });
check("GAS 連携は誤った秘密・不正 Origin を拒否する（未設定環境は 503）", gas.status === 503 || (gas.status === 403 && (code(gas) === "forbidden" || code(gas) === "bad_origin")), `status=${gas.status} code=${code(gas)}`);
const gas2 = await call("POST", "/api/auth/gas", { headers: { "x-gas-secret": "wrong-secret" }, body: { email: "a@example.com" } });
check("GAS 連携は誤った秘密を拒否する（403 か未設定 503）", (gas2.status === 403 && code(gas2) === "forbidden") || (gas2.status === 503 && code(gas2) === "not_configured"), `status=${gas2.status} code=${code(gas2)}`);

const school = await call("POST", "/api/auth/school", { body: {} });
check("学校ログインは ID トークン無しを 400 で拒否する", school.status === 400, `status=${school.status} code=${code(school)}`);

// ── 存在しない API・パス ──
const nf = await call("GET", "/api/no-such-endpoint");
check("存在しない API は 404 を返す", nf.status === 404, `status=${nf.status}`);

// ── セキュリティヘッダ ──
const apiNosniff = (h.headers.get("x-content-type-options") ?? "").toLowerCase();
check("API 応答に nosniff がある", apiNosniff.includes("nosniff"), apiNosniff);
// Vite の開発サーバーは HTML に CSP を付けないため、ビルド/preview か本番だけで確かめる
if (!BASE.includes(":5180")) {
  const top = await fetch(BASE + "/");
  const csp = top.headers.get("content-security-policy") ?? "";
  const xcto = top.headers.get("x-content-type-options") ?? "";
  check("画面応答に nosniff がある", xcto.toLowerCase().includes("nosniff"), xcto);
  check("画面応答に CSP がある", csp.includes("default-src"), csp.slice(0, 80));
  check("画面応答に frame-ancestors 制限がある（GAS iframe 以外は拒否）", /frame-ancestors/.test(csp) && csp.includes("https://script.google.com"), csp.slice(0, 200));
} else {
  console.log("SKIP 画面応答の CSP は開発サーバーでは未設定（preview/本番で確認）");
}

console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures ? 1 : 0);
