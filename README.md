# テスト等練習サイト（P1）

設計書「テスト等練習サイト 設計書 第7版」の P1 をほぼ100％バイブコーディングで実装したものです。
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
DESIGN.md          見た目と操作の決めごと（色・文字・部品・出題画面の情報量・合格ライン）
docs/verification.md  設計書13章の実測結果（V/T-S）
scripts/backup.mjs    本番D1の書き出し
scripts/restore-check.mjs  復元の確認
scripts/retention.mjs 保管期間の削除
scripts/migrate-legacy.mjs 旧サイトの進捗の対応づけ
```

## 追加機能（第7版対応の統合）
- 同意画面（規約は必須・初回ログイン時に研究協力可否を確認）／ランキング参加・ニックネーム／アカウント即時削除（端末画面）
- お知らせ（未読はポップアップ表示・既読を保存、ホームから再表示）、同期待ち件数の表示
- 試験カレンダーと残日数表示（教員・管理者の共有日程と、生徒本人だけが見られる個人日程）
- 数学：分野（中学・1A・2B・3C）で選ぶ／何も選ばない状態が初期値／シード固定の再出題／計算メモ
- 手書きキャンバス（ResizeObserver）／自作テスト（絵文字パレットと重複防止。ログイン中はサーバに保存して自分・クラス・学年に共有、ゲストは端末内のみ。解答は端末内だけでランキング・集計・研究用データには入らない）
- 教員画面：クラス集計・誤答ランキング、問題の個別追加・編集・削除と教材一括取込、お知らせ管理、共有試験日程。管理者のみ研究用データ書き出し
- 自作テストの共有（M3 / 設計書 6.5）: 6問未満は4択または入力式、5問は4択。作成者はニックネームのみ表示し、ゲストには共有しない
- API は `docs/api.md`。ローカル確認は Node 24 以上が必要。`.env` に `DEMO_EMAILS` と `RESEARCH_PID_KEY` を置く。
- テスト：`npx vitest run`、`node tests/api.mjs`、`tests/e2e.mjs`、`tests/e2e-new.mjs`、`tests/m3.mjs`、`tests/desktop.mjs`（開発サーバ起動・seed 後）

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

`main` への push で GitHub Actions（`.github/workflows/deploy.yml`）が
テスト・型チェック・`npm run deploy` を実行する。事前に GitHub リポジトリの
Settings → Secrets and variables → Actions に `CLOUDFLARE_API_TOKEN` を登録する。

手元から実行する場合:

```sh
CLOUDFLARE_API_TOKEN=... npm run deploy
```

D1 は `wrangler.jsonc` の `d1_databases` に従います。初回はリモート D1 に
`worker/schema.sql` を適用し、`worker/seed.sql` で教材を投入してください。

## 運用

```sh
node scripts/backup.mjs --remote            # 本番D1を backups/ に書き出す（週1回＋切替前）
node scripts/backup.mjs --remote --r2       # R2 にも上げる（要 BACKUPS バケット）
node scripts/restore-check.mjs              # 書き出したSQLを別DBへ入れ直し、件数を突き合わせ
node scripts/retention.mjs                  # 保管期間を過ぎた行の削除予定（dry-run）
node scripts/retention.mjs --run            # 実際に削除（毎日3:17のCronでも実行）
node scripts/migrate-legacy.mjs --in old.csv  # 旧サイトの進捗を項目IDへ対応づけ
```

- 保管期間（11.7）: セッション30日 / 監査ログ1年 / 再送判定30日 / レート制限の窓切れ。
  学習記録（item_state・daily_log）は在籍中なので消しません（`worker/retention.ts` の番人）。
- 監視: `GET /api/health` が認証なしで DB の疎通と冊数を返します。
- 旧サイト移行（12.3）: 旧キー＝問題文と答えを NFKC・空白除去して照合。同じキーが複数ある行は
  自動で決めず `ambiguous-*.csv` に、照合できない行は `unmatched-*.csv` に残します。
  `--write` は旧キーから決まる event_id で二重加算を防ぎます。

## 教材の扱い

市販教材（ターゲット1900 など）の本文は同梱していません。漢字データは既存サイトの
登録内容から抽出したもので、英単語は自作のサンプル20語です。外部フォント・外部URLは
使っていません（学校のフィルタ対策）。

## 認証（P1）

- 個人メールに届く6桁コードでログイン（PINは使いません）。
- ログイン案内はモーダルで表示します。学校Chromebookを先に使う方法を案内し、個人端末から始める場合は仮登録へ進みます。
- Chromebookは、[`apps-script/`](./apps-script/) のHtmlService中継を入口にすると、学校アカウントのIDトークンを受け取り、起動時に `/api/auth/school` へ送って自動ログインします。Apps Scriptプロジェクトへ `Code.gs` と `Index.html` を追加し、スクリプトプロパティ `APP_URL` にこのサイトのHTTPS URLを設定して、「アクセスしているユーザーとして実行」・学校ドメイン内限定のウェブアプリとしてデプロイします。ChromebookではそのウェブアプリURLを開きます。通常のCloudflare配信URLには中継がないため、直接開いた場合は自動ログインできません。
- `/api/auth/school` は Google ID トークンを受けます。
  `GOOGLE_CLIENT_ID`（中継GASが返すトークンの `aud`）と `SCHOOL_DOMAIN` を設定すると有効になります。初回は名簿の
  メール（`users.school_email_hash` の SHA-256）で照合し、以後は不変の `google_sub` で
  紐づけます。名簿に別の sub が付いている行は上書きしません（409）。
- Chromebookでの個人メール登録は、メールアドレスを2回入力して保存するだけで、確認コードは送信しません。個人端末からそのメールでログイン要求したときに確認コードを送ります。
- 個人端末から先に使う場合は、学年・組・番号・姓を名簿と照合し、個人メールの確認コードが届いてから仮アカウントを利用できます。後日Chromebookで自動ログインすると、該当する仮アカウントがある場合は端末画面へ移動し、本人のアカウントを選んで記録を統合できます。
- セッションは HttpOnly Cookie、SameSite=Strict、30日（絶対90日）。端末は5台まで。
- 動作確認用に `DEMO_EMAILS` に列挙した宛先だけ、応答に `devCode` を返します。
  **本番の `wrangler.jsonc` には入れない**（入れると誰でもその宛先でログインできる）。
  ローカルで E2E を回すときだけ、起動時に渡します。

  ```
  npx wrangler dev --port 8787 --var DEMO_EMAILS:demo.student@example.com,demo.student2@example.com,demo.other@example.com,demo.teacher@example.com,demo.admin@example.com
  ```

  本番は未設定のままなので、応答に `devCode` は出ません。

## ライセンス

GNU Affero General Public License v3.0（AGPL-3.0-only）。全文は `LICENSE`。
ネットワーク越しにこのソフトウェアを使わせる場合も、改変版のソースを公開する必要があります。
