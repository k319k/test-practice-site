import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

/**
 * public/data/*.json を D1 用の SQL に変換する。
 * 使い方: node scripts/seed.mjs > worker/seed.sql
 */
const kanji = JSON.parse(readFileSync("public/data/kanji.json", "utf8"));
const english = JSON.parse(readFileSync("public/data/english.json", "utf8"));
const math = JSON.parse(readFileSync("public/data/math.json", "utf8"));
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const out = [];
for (const t of ["sync_events","item_state","daily_log","sessions","email_auth","items","books","notice_reads","notices","exam_events","ranking_cache","users"]) out.push(`DELETE FROM ${t};`);

for (const book of [...kanji, ...english, ...math]) {
  out.push(
    `INSERT INTO books (id, subject, kind, title, version, scope, note, item_count) VALUES (${q(book.id)},${q(book.subject)},${q(book.kind)},${q(book.title)},${book.version ?? 1},'school',${q(book.note ?? "")},${book.items.length});`,
  );
  for (const it of book.items) {
    const id = `${book.id}:${it.no}`;
    out.push(
      `INSERT INTO items (id, book_id, no, prompt, answer, gen, distractors, reading, sentence, choices, explanation) VALUES (${q(id)},${q(book.id)},${it.no},${q(it.prompt)},${q(it.answer)},${it.gen ? q(it.gen) : "NULL"},${it.distractors ? q(JSON.stringify(it.distractors)) : "NULL"},${it.reading ? q(it.reading) : "NULL"},${it.sentence ? q(it.sentence) : "NULL"},${it.choices ? q(JSON.stringify(it.choices)) : "NULL"},${it.explanation ? q(it.explanation) : "NULL"});`,
    );
  }
}

// お知らせ（サンプル）
out.push(
  `INSERT INTO notices (id, body, audience, created_by, author, created_at) VALUES ('n1','12月の小テストは p.97〜110 から出ます。5問セットで毎日続けましょう。','all',NULL,'国語科','2026-12-08T09:00:00.000Z');`,
);

// デモ用のクラスと生徒（動作確認用。実名は入れない）
const classes = [
  { klass: "3-1", n: 8 },
  { klass: "3-2", n: 7 },
];
let i = 0;
for (const c of classes) {
  for (let k = 0; k < c.n; k++) {
    i++;
    const id = `demo-${c.klass}-${k + 1}`;
    const name = `デモ生徒${i}`;
    out.push(
      `INSERT INTO users (id, school_no, status, grade, klass, name, nickname, role, rank_opt_in) VALUES (${q(id)},${q("D" + i)},'active','3',${q(c.klass)},${q(name)},${k === 0 ? q(`ニックネーム${i}`) : "NULL"},'student',${k % 2 === 0 ? 1 : 0});`,
    );
  }
}
// 教員
out.push(
  `INSERT INTO users (id, school_no, status, grade, klass, name, nickname, role, rank_opt_in) VALUES ('demo-teacher','T1','active','3','1','デモ教員',NULL,'teacher',0);`,
);

out.push(
  `INSERT INTO users (id, school_no, status, grade, klass, name, nickname, role, rank_opt_in) VALUES ('demo-admin','A1','active',NULL,NULL,'デモ管理者',NULL,'admin',0);`,
);

// デモ用ログイン（email_auth）。コードは /api/auth/email/start で毎回発行する
const demoMails = [
  ["demo-3-1-1", "demo.student@example.com"],
  ["demo-3-1-2", "demo.student2@example.com"],
  ["demo-3-2-1", "demo.other@example.com"],
  ["demo-teacher", "demo.teacher@example.com"],
  ["demo-admin", "demo.admin@example.com"],
];
for (const [uid, mail] of demoMails) {
  const h = createHash("sha256").update(mail.toLowerCase()).digest("hex");
  out.push(
    `INSERT INTO email_auth (id, user_id, email_enc, email_hash, status) VALUES (${q("ea-" + uid)},${q(uid)},${q(mail)},${q(h)},'verified');`,
  );
}

// デモの日次記録（ランキング用、過去7日）
const rand = (seed) => {
  const h = createHash("sha256").update(String(seed)).digest();
  return h[0] / 255;
};
for (let d = 0; d < 7; d++) {
  const date = new Date(Date.UTC(2026, 11, 9) - d * 864e5).toISOString().slice(0, 10);
  let j = 0;
  for (const c of classes) {
    for (let k = 0; k < c.n; k++) {
      j++;
      const id = `demo-${c.klass}-${k + 1}`;
      const n = Math.floor(rand(`${id}-${d}`) * 60);
      if (n === 0) continue;
      out.push(
        `INSERT INTO daily_log (user_id,date,cnt_self,cnt_choice,cnt_typed,cnt_ranked,discarded,sum_ms,study_sec) VALUES (${q(id)},${q(date)},0,${n},0,${Math.floor(n * 0.7)},1,${n * 3000},${n * 3});`,
      );
    }
  }
}

writeFileSync("worker/seed.sql", out.join("\n") + "\n");
console.log(`seed.sql: ${out.length} statements`);
