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
  /** GAS（実行ユーザー=自分）から学校アカウントのメールを受け取る共有秘密。未設定なら GAS 経由のログインは止まる */
  GAS_BRIDGE_SECRET: string().optional(),
  /** 研究用の仮名ID(pid)の秘密鍵（11.5）。別管理の Secret。未設定なら研究用の書き出しだけ止まる */
  RESEARCH_PID_KEY: string().optional(),
});
