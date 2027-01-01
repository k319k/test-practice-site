// 第78回の回帰テスト: 仮アカウントは個人メールを登録できない（Worker 側で拒否）
// 仮登録フローには demo.other@example.com を使うため、ローカル D1 の email_auth 行を
// 一時的に退避→削除し、テスト後に元の行へ戻す。
// 使い方: BASE=http://localhost:5180 node tests/round3-api.mjs
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const BASE = process.env.BASE ?? "http://localhost:5180";
let failures = 0;
const check = (name, cond, extra = "") => {
  if (cond) console.log("PASS", name);
  else { failures++; console.log("FAIL", name, extra); }
};

const dir = path.resolve(".void/v3/d1/miniflare-D1DatabaseObject");
const dbFile = fs.readdirSync(dir).find((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
if (!dbFile) throw new Error("ローカル D1 の SQLite が見つかりません");
const db = new DatabaseSync(path.join(dir, dbFile));

const EMAIL = "demo.other@example.com";
const original = db.prepare("SELECT * FROM email_auth WHERE user_id = ?").get("demo-3-2-1");
if (!original) throw new Error("demo.other の email_auth 行が見つかりません");
const cols = Object.keys(original);
const insertSql = `INSERT INTO email_auth (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`;

function client() {
  let jar = {};
  let csrf = null;
  const call = async (method, p, body) => {
    const headers = { "content-type": "application/json", cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") };
    if (csrf) headers["x-csrf"] = csrf;
    const res = await fetch(BASE + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(";");
      const i = kv.indexOf("=");
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (/Max-Age=0/i.test(sc)) delete jar[k]; else jar[k] = v;
    }
    const json = await res.json().catch(() => ({}));
    return { status: res.status, ...json };
  };
  return {
    call,
    setCsrf(v) { csrf = v; },
    async boot() { const r = await call("POST", "/api/bootstrap", {}); csrf = r.data.csrf; return r.data; },
  };
}

let provisionalUserId = null;
try {
  db.prepare("DELETE FROM email_auth WHERE id = ?").run(original.id);
  const c = client();
  await c.boot();
  let r = await c.call("POST", "/api/auth/claim/start", {
    grade: "3", klass: "2", schoolNo: "D9", familyName: "デモ", email: EMAIL,
  });
  check("仮登録の開始", r.status === 200 && !!r.data?.devCode, JSON.stringify(r).slice(0, 200));
  r = await c.call("POST", "/api/auth/email/verify", { email: EMAIL, code: r.data.devCode });
  check("仮アカウントのログイン", r.status === 200 && r.data?.user?.status === "provisional", JSON.stringify(r).slice(0, 200));
  provisionalUserId = r.data?.user?.id ?? null;
  c.setCsrf(r.data?.csrf);

  r = await c.call("POST", "/api/auth/link/register", { email: "prov-link@example.com", email2: "prov-link@example.com" });
  check("仮アカウントの個人メール登録は 403 provisional", r.status === 403 && r.code === "provisional", JSON.stringify(r));

  const row = db.prepare("SELECT status, user_id FROM email_auth WHERE email_hash = ?").get(original.email_hash);
  check("拒否時は仮アカウントのメール確認状態（verified）を書き換えない", !!row && row.status === "verified" && row.user_id === provisionalUserId, JSON.stringify(row));
} finally {
  if (provisionalUserId) {
    db.prepare("DELETE FROM email_auth WHERE user_id = ?").run(provisionalUserId);
    db.prepare("DELETE FROM users WHERE id = ? AND status = 'provisional'").run(provisionalUserId);
  }
  db.prepare("DELETE FROM email_auth WHERE email_hash = ?").run(original.email_hash);
  db.prepare(insertSql).run(...cols.map((k) => original[k]));
  db.close();
}

console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);
