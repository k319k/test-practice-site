# テスト等練習サイト

学校の Chromebook と個人端末から使う、教材の練習・学習記録サイトです。画面と出題ロジックは React / TypeScript、API とデータベースは Cloudflare Worker / D1 で構成します。学校 Chromebook では必要に応じて Google Apps Script（GAS）を学校アカウント認証の中継に使います。

## 実装状況

主要な P1〜P3 機能はコードに実装されています。P2/P3 相当の機能として、習熟度・期限付き学習・タイマー、数学問題生成、教員向けクラス集計とランキング、お知らせ、キーボード操作、仮名化した研究データの出力、自作テストの共有などがあります。機能ごとの検証記録は [`docs/verification.md`](./docs/verification.md)、API の契約は [`docs/api.md`](./docs/api.md) を参照してください。

ただし、**機能が実装されていることと、本番運用まで検証済みであることは別です**。外部サービスの実メール到達、学校アカウントを使った本番 GAS 連携、実機・アクセシビリティ確認、未配備の変更や D1 マイグレーションなどは、検証記録と現在の配備先を確認してください。GitHub Actions の Cloudflare 配備には `CLOUDFLARE_API_TOKEN` の登録が必要です。

設計照合に使える資料は [`DESIGN.md`](./DESIGN.md)、API 仕様、検証記録です。設計書第7版 PDF 本体はこのリポジトリには含まれていません。

## システム構成

```text
利用者のブラウザー
  ├─ React の画面・出題エンジン
  ├─ localStorage（画面設定、ゲスト情報、未送信の学習イベントなど）
  └─ 同一オリジンの /api
         │
         ▼
Cloudflare Worker（worker/index.ts）
  ├─ 認証・権限確認・学習同期・教員 API
  ├─ 静的画面配信
  └─ Cloudflare D1（唯一のサーバー側データベース）

学校 Chromebook の場合:
ブラウザー → GAS HtmlService（画面配信・google.script.run API中継）→ Worker → D1
```

| 部分 | 役割 | 永続データ |
| --- | --- | --- |
| React / ブラウザー | 学習画面、設定、オフライン中のキュー。ログイン後のイベントを API へ同期 | 端末内の `localStorage` |
| Cloudflare Worker | API、セッション、アクセス制御、静的ファイル配信 | D1 を読み書き |
| Cloudflare D1 | 利用者、教材、学習状態、日次集計、お知らせ、日程、研究データ | サーバー側の正本 |
| Google Apps Script | 画面を配信し、APIをWorkerへ中継。学校IDトークンとAPIセッションを中継 | APIセッションCookieをGASユーザー単位で保持 |

GAS にデータベースやアプリ API はありません。Cloudflare と GAS の実装・設定は、それぞれ [`docs/implementation-cloudflare.md`](./docs/implementation-cloudflare.md) と [`docs/implementation-gas.md`](./docs/implementation-gas.md) を参照してください。

## リポジトリの主な場所

```text
src/                    React 画面とアプリの状態管理
src/engine/             出題・採点ロジック
src/lib/                API クライアント、端末内保存、教材・学習機能
pages/                  Void の画面ルートとサーバー側データ取得
worker/index.ts         Cloudflare Worker API と静的配信
worker/schema.sql       新規 D1 用の全体スキーマ
worker/migrations/      既存 D1 用の順次適用 SQL
worker/seed.sql         ローカル動作確認用の教材・デモデータ
public/data/            教材データ（漢字・英語・数学）
apps-script/            GAS 認証中継の Code.gs / Index.html
scripts/                seed 生成、バックアップ、保持期間処理、旧データ移行
tests/                  単体・API・ブラウザー・画面サイズのテスト
DESIGN.md               画面・操作の設計資料
docs/api.md             API 仕様
docs/verification.md    機能・テスト・本番確認の記録
```

## 開発とテスト

Node.js 24 以上を使います。

```sh
npm ci
npm run db:schema       # ローカル D1 に worker/schema.sql を適用
npm run db:seed         # ローカル D1 に教材とデモデータを投入
npm run dev             # Vite / Void の開発サーバー（http://localhost:5180）
```

`npm run db:seed` は複数テーブルの全レコードを削除してからデモデータを再投入するため、**本番 D1 では実行しないでください**。E2E でデモログインを使う場合は、ローカル専用 `.env` に `DEMO_EMAILS` と `RESEARCH_PID_KEY` を設定します。本番には `DEMO_EMAILS` を設定しません。

```sh
npm test                 # Vitest 単体テスト
npm run typecheck        # TypeScript 型チェック
npm run build            # 本番ビルド
```

API・ブラウザーのテストには開発サーバーとローカル D1 の準備が必要です。対象スクリプトと実行結果は [`docs/verification.md`](./docs/verification.md) を参照してください。

## デプロイ概要

`void.config.ts` が Worker 名、D1 バインディング、互換日、公開設定を管理します。`main` への push または手動実行で GitHub Actions がテスト・型チェックを行い、`npm run deploy` で Cloudflare に配備します。Actions の Secrets に `CLOUDFLARE_API_TOKEN`、必要に応じて Variables に `CLOUDFLARE_WORKERS_SUBDOMAIN` を設定します。

本番 D1 の初期構築・更新は、バックアップを取ったうえで [`docs/implementation-cloudflare.md`](./docs/implementation-cloudflare.md) の手順に従ってください。`worker/migrations/` の SQL は既存 DB 用です。教材更新用スクリプトはデモ用 DB を初期化するため、本番教材の更新には教員画面または内容を確認した専用の更新手順を使います。

## ログイン方式

- **学校 Chromebook**: GAS のウェブアプリを開くと、学校アカウントの ID トークンを GAS が中継し、Worker が検証してログインします。通常の Cloudflare URL を直接開くだけではこの自動ログインは行われません。
- **個人端末**: メール確認コードでログインします。Chromebook を先に使う場合は自動ログイン後に任意で個人メールを登録できます。個人端末を先に使う場合は仮アカウントを登録し、後日 Chromebook で本人のアカウントを選んで本登録・統合します。
- セッションは HttpOnly Cookie で管理します。初回ログインでは利用規約への同意と研究協力可否の回答を確認します。研究への協力は任意です。

GAS の公開設定、トークンの受け渡し、Cloudflare 側の認証設定は [`docs/implementation-gas.md`](./docs/implementation-gas.md) を参照してください。

## ライセンスと教材

GNU Affero General Public License v3.0（AGPL-3.0-only）。全文は [`LICENSE`](./LICENSE) にあります。

市販教材の本文は同梱していません。教材データの出典・更新は、各教材ファイルとライセンスを確認してください。
