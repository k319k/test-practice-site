#!/usr/bin/env node
/**
 * 旧サイトからの移行（設計書 12.3 段階1）。旧進捗を新しい項目IDへ対応づける。
 *
 * 使い方:
 *   node scripts/migrate-legacy.mjs --in legacy.csv            # 対応づけだけ（既定は dry-run）
 *   node scripts/migrate-legacy.mjs --in legacy.csv --write     # ローカルD1へ item_state を書く
 *   node scripts/migrate-legacy.mjs --in legacy.csv --write --remote  # 本番（承認があるときだけ）
 *
 * 入力 CSV の列: user_id, prompt, answer, book_id(任意), asked, correct, err
 *   旧サイトの書き出しをそのまま使えるように、見出し行は必須。
 * 照合できなかった行・曖昧な行は unmatched.csv / ambiguous.csv に書き出す。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { legacyKey, matchLegacy, summarizeMatch } from "../worker/legacy.ts";

const args = process.argv.slice(2);
const inIdx = args.indexOf("--in");
if (inIdx < 0) {
  console.error("--in legacy.csv が必要です");
  process.exit(1);
}
const input = path.resolve(args[inIdx + 1]);
const write = args.includes("--write");
const remote = args.includes("--remote");
const dbName = process.env.DB_NAME ?? "test-practice-site";
const outDir = path.resolve("backups");
fs.mkdirSync(outDir, { recursive: true });

// ── CSV を読む（引用符付きのセルに対応）──
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (c !== "\r") cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const text = fs.readFileSync(input, "utf8");
const table = parseCsv(text).filter((r) => r.length > 1 || r[0]);
const header = table.shift().map((h) => h.trim());
const col = (name) => header.indexOf(name);
for (const need of ["user_id", "prompt", "answer"]) {
  if (col(need) < 0) {
    console.error(`CSV に ${need} 列がありません（見出し: ${header.join(", ")}）`);
    process.exit(1);
  }
}
const rows = table.map((cells) => {
  const get = (name) => {
    const i = col(name);
    return i >= 0 ? (cells[i] ?? "").trim() : "";
  };
  return {
    userId: get("user_id"),
    key: legacyKey(get("prompt"), get("answer")),
    bookId: get("book_id") || undefined,
    asked: Number(get("asked") || 0),
    correct: Number(get("correct") || 0),
    err: Number(get("err") || 0),
    prompt: get("prompt"),
    answer: get("answer"),
  };
});

// ── 新サイトの項目を読む ──
const d1 = (sql, target = remote ? "--remote" : "--local") =>
  execFileSync("npx", ["wrangler", "d1", "execute", dbName, target, "--json", "--command", sql], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
function parseD1(out) {
  const start = out.indexOf("[");
  if (start < 0) return [];
  return JSON.parse(out.slice(start));
}
const items = parseD1(d1("SELECT id, book_id, prompt, answer FROM items"))[0]?.results ?? [];
console.log(`新サイトの項目: ${items.length} 件 / 旧進捗: ${rows.length} 行`);

const result = matchLegacy(rows, items);
const s = summarizeMatch(result);
console.log(`一致 ${s.matched} / 不一致 ${s.unmatched} / 曖昧 ${s.ambiguous}（合計 ${s.total}）`);

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
if (result.unmatched.length) {
  const f = path.join(outDir, `unmatched-${stamp}.csv`);
  fs.writeFileSync(
    f,
    "user_id,prompt,answer,book_id\n" +
      result.unmatched.map((r) => [r.userId, r.prompt, r.answer, r.bookId ?? ""].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n"),
  );
  console.log(`照合できなかった行: ${f}`);
}
if (result.ambiguous.length) {
  const f = path.join(outDir, `ambiguous-${stamp}.csv`);
  fs.writeFileSync(f, "user_id,prompt,answer,candidates\n" + result.ambiguous.map((r) => `"${r.row.userId}","${r.row.prompt}","${r.row.answer}","${r.itemIds.join(";")}"`).join("\n"));
  console.log(`曖昧な行（自動で決めない）: ${f}`);
}

if (!write) {
  console.log("書き込みはしていません。--write を付けると item_state を更新します。");
  process.exit(s.ok ? 0 : 2);
}

// ── item_state を書く（既にあれば回数を加算し、状態は新しい側を採る）──
// 同じ旧進捗を2回流しても二重に足さないよう、旧キーから決まった event_id を
// sync_events に残し、既にあれば飛ばす（12.3「移行件数が旧記録と一致」）。
const target = remote ? "--remote" : "--local";
const { createHash } = await import("node:crypto");
let written = 0;
let skipped = 0;
for (const m of result.matched) {
  const uid = m.row.userId || "";
  if (!uid) continue;
  const eventId = "legacy:" + createHash("sha256").update(`${uid}\u0001${m.row.key}`).digest("hex").slice(0, 32);
  const seen = Number(parseD1(d1(`SELECT count(*) AS c FROM sync_events WHERE event_id='${eventId}'`, target))[0]?.results?.[0]?.c ?? 0);
  if (seen > 0) {
    skipped += 1;
    continue;
  }
  const sql = `INSERT INTO item_state (user_id, item_id, dir, asked, correct, err, last_asked, last_wrong, ok_days, ms_ema, streak, level, err_seed, client_at)
    VALUES ('${uid}','${m.itemId}','fwd',${m.row.asked ?? 0},${m.row.correct ?? 0},${m.row.err ?? 0},0,0,0,3000,0,0,NULL,0)
    ON CONFLICT(user_id, item_id, dir) DO UPDATE SET
      asked = asked + excluded.asked,
      correct = correct + excluded.correct,
      err = err + excluded.err;
    INSERT OR IGNORE INTO sync_events (event_id, user_id, received_at) VALUES ('${eventId}','${uid}',datetime('now'))`;
  d1(sql, target);
  written += 1;
}
console.log(`item_state を ${written} 件更新、${skipped} 件は移行済みのため飛ばしました${remote ? "（本番）" : "（ローカル）"}。`);
if (s.ambiguous > 0) {
  console.error("曖昧な行が残っています。自動では決めていません。一覧を確認してください。");
  process.exit(2);
}
