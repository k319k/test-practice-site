/**
 * 保管期間を過ぎたデータの削除（設計書 11.7）。
 *
 * 消してよいのは次の4つだけ。学習記録（item_state / daily_log / daily_book_log）は在籍中は消さない。
 *   - sessions  最終利用から30日（絶対期限90日はログイン時に別途判定済み）
 *   - audit_log 1年
 *   - sync_events の重複判定用の記録は30日（event_id は再送の判定にだけ使う）
 *   - rate_limits は窓が過ぎた行（回数の数え直しに不要）
 *
 * SQL をここで組み立て、実行は scripts/retention.mjs（wrangler d1 execute）。
 * 純粋関数にして、日付の境界を単体テストで固定する。
 */

export interface RetentionRule {
  table: string;
  /** 何を消すか（説明用） */
  what: string;
  sql: string;
  /** 判定に使う日時（ISO8601）。テストで固定できるように引数で受ける。 */
  cutoff: string;
}

const DAY = 86400_000;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function retentionPlan(now: number): RetentionRule[] {
  return [
    {
      table: "sessions",
      what: "最終利用から30日を過ぎたセッション",
      cutoff: iso(now - 30 * DAY),
      sql: `DELETE FROM sessions WHERE last_seen_at < '${iso(now - 30 * DAY)}'`,
    },
    {
      table: "audit_log",
      what: "1年を過ぎた監査ログ",
      cutoff: iso(now - 365 * DAY),
      sql: `DELETE FROM audit_log WHERE created_at < '${iso(now - 365 * DAY)}'`,
    },
    {
      table: "sync_events",
      what: "30日を過ぎた再送判定の記録",
      cutoff: iso(now - 30 * DAY),
      sql: `DELETE FROM sync_events WHERE received_at < '${iso(now - 30 * DAY)}'`,
    },
    {
      table: "rate_limits",
      what: "窓が過ぎたレート制限の行",
      cutoff: iso(now - 1 * DAY),
      sql: `DELETE FROM rate_limits WHERE window_start < '${iso(now - 1 * DAY)}'`,
    },
  ];
}

/** 削除してよいテーブルか（誤って学習記録を消さないための番人） */
export function assertSafeTables(rules: RetentionRule[]): void {
  const allowed = new Set(["sessions", "audit_log", "sync_events", "rate_limits"]);
  for (const r of rules) {
    if (!allowed.has(r.table)) throw new Error(`削除対象にしてはいけないテーブル: ${r.table}`);
    if (!/^DELETE FROM [a-z_]+ WHERE /.test(r.sql)) throw new Error(`DELETE 以外のSQL: ${r.sql}`);
  }
}
