#!/usr/bin/env node
/**
 * D1 のバックアップ（設計書 12.4: 週1回＋切替前、直近30日を自動で入れ替え）。
 *
 * 使い方:
 *   node scripts/backup.mjs                    # ローカルDBを ./backups/ に書き出す
 *   node scripts/backup.mjs --remote            # 本番D1を書き出す
 *   node scripts/backup.mjs --remote --r2       # 書き出してR2へも上げる（要 BACKUPS バケット）
 *   node scripts/backup.mjs --keep 30           # 残す世代数（既定30）
 *
 * 書き出しは wrangler d1 export の SQL。復元は restore-check.mjs で確認する。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const remote = args.includes("--remote");
const toR2 = args.includes("--r2");
const keepIdx = args.indexOf("--keep");
const keep = keepIdx >= 0 ? Number(args[keepIdx + 1]) : 30;
const dbName = process.env.DB_NAME ?? "test-practice-site";
const dir = path.resolve("backups");

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const file = path.join(dir, `${dbName}-${stamp}.sql`);
fs.mkdirSync(dir, { recursive: true });

const run = (cmd, argv) => execFileSync(cmd, argv, { stdio: "inherit" });

console.log(`書き出し: ${dbName}${remote ? "（本番）" : "（ローカル）"} → ${file}`);
run("npx", ["wrangler", "d1", "export", dbName, "--output", file, ...(remote ? ["--remote"] : ["--local"])]);

const size = fs.statSync(file).size;
// 空の書き出しは失敗とみなす（テーブル定義だけなら数千バイト）
if (size < 1024) {
  console.error(`書き出しが小さすぎます（${size} バイト）。中止します。`);
  process.exit(1);
}
const sql = fs.readFileSync(file, "utf8");
const tables = [...sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?([a-z_]+)"?/g)].map((m) => m[1]);
console.log(`OK: ${(size / 1024).toFixed(0)}KB, テーブル ${tables.length} 個 (${tables.join(", ")})`);

if (toR2) {
  const key = `d1/${path.basename(file)}`;
  console.log(`R2 へ: ${key}`);
  run("npx", ["wrangler", "r2", "object", "put", `${dbName}-backups/${key}`, "--file", file, "--remote"]);
}

// 古い世代を消す（ファイル名が日時順なので名前順で古いものから）
const files = fs
  .readdirSync(dir)
  .filter((f) => f.startsWith(`${dbName}-`) && f.endsWith(".sql"))
  .sort();
const excess = files.length - keep;
if (excess > 0) {
  for (const f of files.slice(0, excess)) {
    fs.unlinkSync(path.join(dir, f));
    console.log(`古い世代を削除: ${f}`);
  }
}
console.log(`保持: ${Math.min(files.length, keep)} 世代（上限 ${keep}）`);
