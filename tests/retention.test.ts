import { describe, expect, it } from "vitest";
import { assertSafeTables, retentionPlan } from "../worker/retention";

/**
 * 設計書 11.7: 保管期間と削除。
 * 消してよいのはセッション・監査ログ・再送判定・レート制限だけ。
 * 学習記録（item_state / daily_log）は在籍中なので絶対に消さない。
 */

const now = Date.parse("2026-12-09T00:00:00.000Z");
const DAY = 86400_000;

describe("保管期間の削除計画（11.7）", () => {
  const plan = retentionPlan(now);

  it("セッションは最終利用から30日", () => {
    const r = plan.find((p) => p.table === "sessions")!;
    expect(r.cutoff).toBe(new Date(now - 30 * DAY).toISOString());
    expect(r.sql).toContain("last_seen_at");
  });

  it("監査ログは1年", () => {
    const r = plan.find((p) => p.table === "audit_log")!;
    expect(r.cutoff).toBe(new Date(now - 365 * DAY).toISOString());
  });

  it("再送判定の記録は30日", () => {
    const r = plan.find((p) => p.table === "sync_events")!;
    expect(r.sql).toContain("received_at");
  });

  it("学習記録は削除対象に入らない", () => {
    const tables = plan.map((p) => p.table);
    expect(tables).not.toContain("item_state");
    expect(tables).not.toContain("daily_log");
    expect(tables).not.toContain("users");
    expect(tables).not.toContain("email_auth");
  });

  it("SQL はすべて DELETE ... WHERE（全件削除しない）", () => {
    for (const r of plan) {
      expect(r.sql).toMatch(/^DELETE FROM [a-z_]+ WHERE /);
    }
  });

  it("誤って学習記録を足すと番人が止める", () => {
    expect(() =>
      assertSafeTables([{ table: "item_state", what: "", cutoff: "", sql: "DELETE FROM item_state WHERE 1" }]),
    ).toThrow();
  });

  it("許可された4テーブルなら通る", () => {
    expect(() => assertSafeTables(plan)).not.toThrow();
  });
});
