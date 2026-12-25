import { defineHandler } from "void";
import apiWorker from "../../worker/index";

/**
 * 既存の API（`worker/index.ts`）を Void の routes から呼ぶ。
 * 中身は変えない。Void は URL の振り分けだけを担当する。
 * （HEAD は Void が GET で拾うので export しない）
 */
const pass = (c: Parameters<Parameters<typeof defineHandler>[0]>[0]) =>
  apiWorker.fetch(c.req.raw, c.env as unknown as Parameters<typeof apiWorker.fetch>[1]);

export const GET = defineHandler(pass);
export const POST = defineHandler(pass);
export const DELETE = defineHandler(pass);
export const PUT = defineHandler(pass);
export const PATCH = defineHandler(pass);
export const OPTIONS = defineHandler(pass);
