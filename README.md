# テスト等練習サイト（P1）

設計書「テスト等練習サイト 設計書 第7版」の P1 を実装したものです。
単一の Cloudflare Worker で、静的配信（React）と `/api` と D1 をまとめて扱います。

## 構成

```
src/               画面（React 19 + TypeScript）
src/engine/        出題エンジン（純粋関数。UIに依存しない）
src/lib/           端末内の保存、APIクライアント、教材読み込み
worker/index.ts    API（/api/*）と静的配信
worker/schema.sql  D1 スキーマ
scripts/seed.mjs   public/data/*.json から D1 投入用 SQL を作る
public/data/       教材データ（漢字10冊・英単語サンプル20語）
tests/engine.test.ts  出題エンジンの単体テスト（設計書 5.3 の計算例）
tests/e2e.mjs         画面の通しテスト（Playwright）
```

## 開発

```sh
npm install
npm run db:schema        # ローカルD1にスキーマ適用
npm run db:seed          # 教材と動作確認用のクラスを投入
npm run worker           # http://localhost:8787 で Worker（dist を配信）
npm run dev              # 画面だけを http://localhost:5180 で（/api は 8787 へ）
npm test                 # 出題エンジンの単体テスト
npm run build            # dist を作る
```

画面を見ながら変えるときは `npm run build && npm run worker` が確実です。

## デプロイ

```sh
CLOUDFLARE_API_TOKEN=... npm run deploy
```

D1 は `wrangler.jsonc` の `d1_databases` に従います。初回はリモート D1 に
`worker/schema.sql` を適用し、`worker/seed.sql` で教材を投入してください。

## 教材の扱い

市販教材（ターゲット1900 など）の本文は同梱していません。漢字データは既存サイトの
登録内容から抽出したもので、英単語は自作のサンプル20語です。外部フォント・外部URLは
使っていません（学校のフィルタ対策）。

## 認証（P1）

- 個人メールに届く6桁コードでログイン（PINは使いません）。
- 学校アカウント（Google ID トークン）は `/api/auth/school` で受ける枠を用意。
  `GOOGLE_CLIENT_ID` と `SCHOOL_DOMAIN` を設定すると有効になります。
- セッションは HttpOnly Cookie、SameSite=Strict、30日（絶対90日）。端末は5台まで。
- 動作確認用に `DEMO_EMAILS` に列挙した宛先だけ、応答に `devCode` を返します。
  公開時は空にしてください。
