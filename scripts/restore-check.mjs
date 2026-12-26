#!/usr/bin/env node
/**
 * 復元の確認（設計書 12.4: バックアップからの復元を確認）。
 *
 * 書き出した SQL を新しい SQLite ファイルへ入れ直し、主要テーブルの件数が
 * 元のローカルDBと一致するかを見る。本番DBには触らない。sqlite3 CLI を使う。
 *
 * 使い方:
 *   node scripts/restore-check.mjs                        # backups/ の最新を使う
 *   node scripts/restore-check.mjs backups/xxx.sql
 *   node scripts/restore-check.mjs --source .wrangler/state/.../xxx.sqlite
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve("backups");
const args = process.argv.slice(2);
const srcIdx = args.indexOf("--source");

function findLocalDb() {
  const base = path.resolve(".wrangler/state/v3/d1/miniflare-D1DatabaseObject");
  const files = fs.readdirSync(base).filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
  // items を持つファイルを選ぶ（metadata は別物）
  for (const f of files) {
    try {
      const n = execFileSync("sqlite3", [path.join(base, f), "select count(*) from items;"], { encoding: "utf8" }).trim();
      if (Number(n) > 0) return path.join(base, f);
    } catch {
      /* 対象外 */
    }
  }
  throw new Error("ローカルDBが見つかりません");
}

const file = srcIdx >= 0
  ? path.resolve(args[srcIdx + 1])
  : (() => {
      const explicit = args.find((a) => a.endsWith(".sql"));
      if (explicit) return path.resolve(explicit);
      const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
      if (!files.length) throw new Error("backups/ に .sql がありません。先に scripts/backup.mjs を実行してください。");
      return path.join(dir, files.at(-1));
    })();

const source = findLocalDb();
const check = path.resolve(".wrangler/restore-check.sqlite");
for (const f of [check, `${check}-shm`, `${check}-wal`]) if (fs.existsSync(f)) fs.unlinkSync(f);

console.log(`復元: ${path.basename(file)}`);
console.log(`元DB: ${path.basename(source)}`);

const sql = fs.readFileSync(file, "utf8");
execFileSync("sqlite3", [check], { input: sql, stdio: ["pipe", "pipe", "pipe"] });

const tables = ["users", "items", "books", "item_state", "daily_log", "sync_events", "exam_events", "audit_log"];
const counts = (db) => {
  const q = tables.map((t) => `select '${t}', count(*) from ${t};`).join(" ");
  const out = execFileSync("sqlite3", ["-separator", "|", db, q], { encoding: "utf8" });
  const m = {};
  for (const line of out.trim().split("\n")) {
    const [t, c] = line.split("|");
    m[t] = Number(c);
  }
  return m;
};

const original = counts(source);
const restored = counts(check);
let bad = 0;
console.log("テーブル          元      復元   一致");
for (const t of tables) {
  const a = original[t] ?? 0;
  const b = restored[t] ?? 0;
  const ok = a === b;
  if (!ok) bad += 1;
  console.log(`${t.padEnd(15)} ${String(a).padStart(7)} ${String(b).padStart(7)}   ${ok ? "OK" : "NG"}`);
}
if (bad > 0) {
  console.error(`不一致 ${bad} 件。復元は失敗です。`);
  process.exit(1);
}
console.log("復元の確認: すべて一致");
