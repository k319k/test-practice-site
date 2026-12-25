import { defineScheduled } from "void";
import { assertSafeTables, retentionPlan } from "../worker/retention";

/**
 * 毎日の保管期間の削除（設計書 11.7）。
 * 中身は `worker/index.ts` の scheduled と同じ。学習記録は消さない。
 */
export const cron = "17 3 * * *";

export default defineScheduled(async (_controller, env) => {
  const plan = retentionPlan(Date.now());
  assertSafeTables(plan);
  const stmts = plan.map((r) => env.DB.prepare(r.sql));
  if (stmts.length) await env.DB.batch(stmts);
});
