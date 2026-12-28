import { defineConfig } from "void/config";

/**
 * Void の設定。pages モード（`pages/` があると有効）で配信し、
 * API と定期削除は既存の `worker/index.ts` をそのまま使う。
 */
export default defineConfig({
  routing: {
    typedRoutes: true,
    // 本番だけ CSP を付ける。開発サーバーは Vite が inline script を差し込むため、
    // 'self' だけだと自分で自分を止めてしまう。
    headers: process.env.NODE_ENV === "production" ? {
      // 画面はインライン script を実行しない（Void のページデータは JSON）。
      "/*": [
        "X-Content-Type-Options: nosniff",
        "Referrer-Policy: no-referrer",
        "Strict-Transport-Security: max-age=31536000; includeSubDomains",
        "Permissions-Policy: camera=(), microphone=(), geolocation=()",
        "Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'self' https://script.google.com https://script.googleusercontent.com; base-uri 'self'; form-action 'self'",
      ],
    } : undefined,
  },
  worker: {
    compatibility_date: "2026-12-01",
    compatibility_flags: ["nodejs_compat"],
  },
  cloudflare: {
    name: "test-practice-site",
    // 既存 Worker はダッシュボードで workers.dev 公開・プレビュー有効のまま作られている。
    // Void は「今の公開設定」を設定に書かないと安全に引き継げないと判断して止まるので、
    // 実測値（routes なし / workers_dev 有効 / preview_urls 有効）を明示する
    routes: [],
    workers_dev: true,
    preview_urls: true,
    d1_databases: [
      {
        binding: "DB",
        database_name: "test-practice-site",
        database_id: "5d5b54e4-be57-4b83-8a65-3b03f01903ac",
      },
    ],
    vars: {
      ENVIRONMENT: "production",
      EMAIL_FROM: "noreply@inkstudy.app",
      GOOGLE_CLIENT_ID: "787757423280-eoa2pa1kpro0r51u3lgmamsgt82kdiqc.apps.googleusercontent.com",
      SCHOOL_DOMAIN: "cgedu.cabinet-cbc.ed.jp",
    },
  },
});
