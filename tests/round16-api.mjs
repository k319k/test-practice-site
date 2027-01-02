// 第93回: 出席番号での仮登録、管理者ロールの引き継ぎ、公共（subject=my の学校教材）の補正を確認する回帰テスト
// 使い方: BASE=http://localhost:5180 node tests/round16-api.mjs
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

const tempIds = ["t-24007", "t-24041", "t-24141", "t-24109"];

async function claim(body) {
  const res = await fetch(BASE + "/api/auth/claim/start", {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ ...body, email: EMAIL }),
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}

function cleanupClaim() {
  const row = db.prepare("SELECT user_id FROM email_auth WHERE email_hash = ?").get(original.email_hash);
  if (row?.user_id) {
    db.prepare("DELETE FROM email_auth WHERE user_id = ?").run(row.user_id);
    db.prepare("DELETE FROM users WHERE id = ? AND status = 'provisional'").run(row.user_id);
  }
}

function cookiesFrom(res) {
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  return list.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
}

try {
  // テストで使うレート制限だけ空にする（本番 DB ではない）
  db.prepare("DELETE FROM rate_limits WHERE bucket LIKE 'claim:%' OR bucket LIKE 'bootstrap:%'").run();
  db.prepare("DELETE FROM email_auth WHERE id = ?").run(original.id);
  for (const id of tempIds) db.prepare("DELETE FROM users WHERE id = ?").run(id);
  const insUser = db.prepare("INSERT INTO users (id, school_no, status, grade, klass, name, role, rank_opt_in) VALUES (?,?,?,?,?,?,?,0)");
  insUser.run("t-24007", "24007", "active", "3", "3-1", "池内飛希", "student");
  insUser.run("t-24041", "24041", "active", "3", "3-1", "草薙依和", "student");
  insUser.run("t-24109", "24109", "active", "3", "3-1", "長谷川雅尚", "admin");
  insUser.run("t-24141", "24141", "active", "3", "3-1", "本西望", "student");

  // 出席番号: 24007=1, 24041=2, 24109=3, 24141=4（数字でない D1〜 は後ろ）
  let r = await claim({ grade: "3", klass: "1", schoolNo: "3", familyName: "長谷川" });
  check("出席番号3で長谷川（管理者）を照合できる", r.status === 200 && !!r.data?.devCode, JSON.stringify(r).slice(0, 200));
  if (r.data?.devCode) {
    const vres = await fetch(BASE + "/api/auth/email/verify", {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ email: EMAIL, code: r.data.devCode }),
    });
    const v = await vres.json();
    const cookie = cookiesFrom(vres);
    const vu = v.data?.user ?? v.user;
    check("仮登録でも管理者ロールを引き継ぐ", vres.status === 200 && vu?.role === "admin" && vu?.status === "provisional", JSON.stringify(v).slice(0, 300));
    const tres = await fetch(BASE + "/api/analytics/class", { headers: { cookie } });
    check("管理者の仮アカウントは管理画面の API に入れる", tres.status === 200, `${tres.status} ${(await tres.text()).slice(0, 120)}`);
  }
  cleanupClaim();

  r = await claim({ grade: "3", klass: "1", schoolNo: "1", familyName: "池内" });
  check("出席番号1で池内（生徒）を照合できる", r.status === 200 && !!r.data?.devCode, JSON.stringify(r).slice(0, 200));
  const stu = db.prepare("SELECT role FROM users WHERE status='provisional' AND name='池内'").get();
  check("生徒の仮アカウントは student のまま", stu?.role === "student", JSON.stringify(stu));
  cleanupClaim();

  r = await claim({ grade: "3", klass: "1", schoolNo: "5", familyName: "長谷川" });
  check("存在しない出席番号5は照合しない", r.status === 403 && r.code === "roster_mismatch", JSON.stringify(r));
  cleanupClaim();

  r = await claim({ grade: "3", klass: "1", schoolNo: "24109", familyName: "長谷川" });
  check("5桁の学籍番号でも引き続き照合できる", r.status === 200 && !!r.data?.devCode, JSON.stringify(r).slice(0, 200));
  cleanupClaim();

  // 公共（旧取り込みで subject='my'）が「その他」に補正され、自作テスト扱いにならないこと
  db.prepare("DELETE FROM items WHERE book_id = 't-koukyou'").run();
  db.prepare("DELETE FROM books WHERE id = 't-koukyou'").run();
  db.prepare("INSERT INTO books (id, subject, kind, title, version, scope, item_count) VALUES ('t-koukyou','my','drill','公共 問題と用語集',1,'school',1)").run();
  db.prepare("INSERT INTO items (id, book_id, no, prompt, answer) VALUES ('t-koukyou:1','t-koukyou',1,'問題','答え')").run();
  const bres = await fetch(BASE + "/api/bootstrap", { method: "POST", headers: { origin: BASE } });
  const b = await bres.json();
  const kou = ((b.data ?? b).books ?? []).find((x) => x.id === "t-koukyou");
  check("教材一覧で公共は subject=other として返る", kou?.subject === "other", JSON.stringify(kou));
} finally {
  cleanupClaim();
  for (const id of tempIds) db.prepare("DELETE FROM users WHERE id = ?").run(id);
  db.prepare("DELETE FROM items WHERE book_id = 't-koukyou'").run();
  db.prepare("DELETE FROM books WHERE id = 't-koukyou'").run();
  db.prepare("DELETE FROM email_auth WHERE email_hash = ?").run(original.email_hash);
  db.prepare(insertSql).run(...cols.map((k) => original[k]));
  db.close();
}

console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);
