// 第92回: 本番名簿の学籍番号（5桁）と仮登録の照合を確認する回帰テスト
// ローカル D1 の email_auth（demo.other@example.com）を一時退避→削除し、テスト後に戻す。
// 使い方: BASE=http://localhost:5180 node tests/round15-api.mjs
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
const tempIds = ["t-24041", "t-24141", "t-24109"];
try {
  db.prepare("DELETE FROM email_auth WHERE id = ?").run(original.id);
  for (const id of tempIds) db.prepare("DELETE FROM users WHERE id = ?").run(id);
  db.prepare("INSERT INTO users (id, school_no, status, grade, klass, name, role, rank_opt_in) VALUES (?,?,?,?,?,?,?,0)")
    .run("t-24041", "24041", "active", "3", "3-1", "草薙依和", "student");
  db.prepare("INSERT INTO users (id, school_no, status, grade, klass, name, role, rank_opt_in) VALUES (?,?,?,?,?,?,?,0)")
    .run("t-24141", "24141", "active", "3", "3-1", "本西望", "student");
  // 生徒に管理者ロールを付けた行（本番の admin-24109 と同じ形）
  db.prepare("INSERT INTO users (id, school_no, status, grade, klass, name, role, rank_opt_in) VALUES (?,?,?,?,?,?,?,0)")
    .run("t-24109", "24109", "active", "3", "3-1", "長谷川雅尚", "admin");

  let r = await claim({ grade: "3", klass: "1", schoolNo: "41", familyName: "草薙" });
  check("出席番号のような下2桁だけの入力では照合しない（5桁の学籍番号）", r.status === 403 && r.code === "roster_mismatch", JSON.stringify(r));

  r = await claim({ grade: "3", klass: "1", schoolNo: "24141", familyName: "草薙" });
  check("下2桁が同じ別の学籍番号・別の姓では照合しない", r.status === 403 && r.code === "roster_mismatch", JSON.stringify(r));

  r = await claim({ grade: "3", klass: "1", schoolNo: "24041", familyName: "草薙" });
  check("5桁の学籍番号で一致する", r.status === 200 && !!r.data?.devCode, JSON.stringify(r).slice(0, 200));
  cleanupClaim();

  r = await claim({ grade: "3", klass: "1", schoolNo: "24109", familyName: "長谷川" });
  check("管理者ロールの実在アカウントも名簿として照合する", r.status === 200 && !!r.data?.devCode, JSON.stringify(r).slice(0, 200));
  cleanupClaim();

  r = await claim({ grade: "3", klass: "1", schoolNo: "29", familyName: "長谷川" });
  check("名簿に無い番号・姓は照合しない", r.status === 403 && r.code === "roster_mismatch", JSON.stringify(r));
  cleanupClaim();
} finally {
  cleanupClaim();
  for (const id of tempIds) db.prepare("DELETE FROM users WHERE id = ?").run(id);
  db.prepare("DELETE FROM email_auth WHERE email_hash = ?").run(original.email_hash);
  db.prepare(insertSql).run(...cols.map((k) => original[k]));
  db.close();
}

console.log(failures === 0 ? "ALL PASS" : `${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);
