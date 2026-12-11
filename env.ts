import { defineEnv, string } from "void/env";

/**
 * 環境変数の一覧。実値は .env（ローカル）と Worker の Secret（本番）に置く。
 * どれも任意。未設定なら該当機能だけ止まる（デモログイン・メール送信・Google ログイン）。
 */
export default defineEnv({
  APP_ORIGIN: string().optional(),
  EMAIL_FROM: string().optional(),
  RESEND_API_KEY: string().optional(),
  DEMO_EMAILS: string().optional(),
  GOOGLE_CLIENT_ID: string().optional(),
  SCHOOL_DOMAIN: string().optional(),
  GOOGLE_JWKS_URL: string().optional(),
});
