#!/usr/bin/env node
/**
 * 保管期間を過ぎたデータの削除（設計書 11.7）。毎日1回、外部のスケジューラから叩く。
 *
 * 使い方:
 *   node scripts/retention.mjs             # 何が消えるかだけ表示（dry-run。既定）
 *   node scripts/retention.mjs --run       # ローカルDBで実際に削除
 *   node scripts/retention.mjs --run --remote  # 本番D1で削除（承認があるときだけ）
 *
 * 消す対象は worker/retention.ts に固定（sessions / audit_log / sync_events / rate_limits）。
 * 学習記録 item_state / daily_log は消さない。
 */
import { execFileSync } from "node:child_process";
import { retentionPlan } from "../worker/retention.ts";

const args = process.argv.slice(2);
const run = args.includes("--run");
const remote = args.includes("--remote");
const dbName = process.env.DB_NAME ?? "test-practice-site";

const plan = retentionPlan(Date.now());
const target = remote ? "--remote" : "--local";

const d1 = (sql) =>
  execFileSync("npx", ["wrangler", "d1", "execute", dbName, target, "--json", "--command", sql], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });

function parse(out) {
  const start = out.indexOf("[");
  if (start < 0) return [];
  return JSON.parse(out.slice(start));
}

function count(table, where) {
  const rows = parse(d1(`SELECT count(*) AS c FROM ${table} ${where}`));
  return Number(rows[0]?.results?.[0]?.c ?? 0);
}

console.log(`対象: ${dbName}${remote ? "（本番）" : "（ローカル）"} / ${run ? "実行" : "dry-run"}`);
let total = 0;
for (const rule of plan) {
  // dry-run も実行も、条件部分は DELETE FROM x WHERE 以降をそのまま使う
  const where = rule.sql.slice(rule.sql.indexOf(" WHERE ") + 1);
  const before = count(rule.table, where);
  if (!run) {
    total += before;
    console.log(`${rule.table.padEnd(13)} ${String(before).padStart(6)} 件  ${rule.what} (${rule.cutoff})`);
    continue;
  }
  // 実行後の件数で消えた数を出す（wrangler の --json に changes が無いため）
  let changed = 0;
  if (before > 0) {
    d1(rule.sql);
    changed = before - count(rule.table, where);
  }
  total += changed;
  console.log(`${rule.table.padEnd(13)} ${String(changed).padStart(6)} 件削除  ${rule.what}`);
}

console.log(`${run ? "削除" : "削除予定"}: 合計 ${total} 件`);
if (!run) console.log("実行するには --run を付けてください。");
