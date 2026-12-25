# Google Apps Script（GAS）側の実装・設定

## GAS の役割

このリポジトリの GAS は、学校 Chromebook で Google アカウント認証を始めるための **HtmlService 中継**です。データベース、教材、学習 API、利用者情報の管理は行いません。アプリのデータベースは Cloudflare D1 です。

```text
Chromebook
  └─ GAS ウェブアプリ（apps-script/Index.html）
       ├─ Cloudflare サイトを iframe で表示
       └─ google.script.run で GAS 関数を呼び出す
            └─ ScriptApp.getIdentityToken() を取得
                 ↓ postMessage（送信元・送信先 origin を検証）
Cloudflare Worker /api/auth/school
  ├─ Google ID トークンの署名・aud・iss・期限・学校ドメインを検証
  ├─ D1 の名簿と初回照合し、以後は google_sub で照合
  └─ D1 にセッションを作成
```

関連ファイルは [`../apps-script/Code.gs`](../apps-script/Code.gs) と [`../apps-script/Index.html`](../apps-script/Index.html) です。`Code.gs` は HTTPS の `APP_URL` を検証してアプリを表示し、`getSchoolIdentityToken()` は学校アカウントの ID トークンを返します。`Index.html` は iframe の `source`、origin、メッセージ種別を検証し、一度だけ要求に応答します。Worker は受け取ったトークンを検証して D1 の利用者・セッションと結びつけます。

ID トークンを D1 や Apps Script Properties に保存する構成ではありません。個人メール認証、教材管理、学習同期、研究データ処理も GAS では行いません。

## Apps Script プロジェクトの準備

1. Apps Script で新しいプロジェクトを作成します。
2. このリポジトリの `apps-script/Code.gs` をスクリプトファイルとして、`apps-script/Index.html` を HTML ファイルとして追加します。HTML ファイル名は `Index` にします。
3. **プロジェクトの設定 → スクリプト プロパティ**に `APP_URL` を追加し、Cloudflare サイトの HTTPS URL を設定します。末尾の `/` を含む URL を使う場合は iframe の送信元 origin と Worker の許可設定が合うことを確認してください。
4. ウェブアプリとしてデプロイします。実行ユーザーはアクセスしているユーザー、アクセスできるユーザーは学校の運用ポリシーに合う範囲に限定します。
5. Chromebook では通常の Cloudflare URL ではなく、デプロイした GAS ウェブアプリ URL を開きます。

GAS の公開範囲は学校の Google Workspace 管理者のポリシーに従ってください。広く公開したり、信頼できないサイトを `APP_URL` に設定したりしないでください。

## Cloudflare 側で必要な設定

GAS が発行するトークンを受け入れるには Worker 側も設定します。

- `GOOGLE_CLIENT_ID`: 受け取る ID トークンの audience (`aud`) と一致させます。
- `SCHOOL_DOMAIN`: 許可する学校ドメインを設定します。
- `GOOGLE_JWKS_URL`: 必要な場合のみ Google の公開鍵 URL を上書きします。未設定時は Worker の既定値を使います。
- Cloudflare の Content Security Policy の `frame-ancestors` に GAS の表示元が許可されていることを確認します。現在の [`../void.config.ts`](../void.config.ts) は `script.google.com` と `script.googleusercontent.com` を許可しています。
- Google トークンは Worker の `/api/auth/school` で署名、発行者、audience、有効期限、許可ドメインを検証します。初回は D1 の `school_email_hash` と照合し、名簿のアカウントに他の Google ID が紐づいている場合は自動で上書きしません。

変数の配置・管理方法は [`implementation-cloudflare.md`](./implementation-cloudflare.md) の「Cloudflare の設定値」を参照してください。トークン検証を無効化したり、学校ドメインの確認を省略したりして動作確認を通すのではなく、両側の設定を一致させます。

## 確認手順と制限

1. GAS のウェブアプリ URL を学校アカウントで開き、サイトの iframe が表示されることを確認します。
2. Worker の `GOOGLE_CLIENT_ID` と `SCHOOL_DOMAIN` を設定した対象環境でログインし、D1 の名簿アカウントと正しく対応することを確認します。
3. 名簿にないユーザーは拒否され、他の Google アカウントに既に紐づく名簿は自動上書きされないことを確認します。
4. 通常の Cloudflare URLを直接開いた場合に学校アカウントの自動ログインが行われないことを確認します。

ローカルの API テストだけでは Google Workspace の実アカウント、GAS のデプロイ設定、学校ネットワークでの iframe 表示・トークン取得は検証できません。実アカウントによる確認結果とデプロイ版を [`verification.md`](./verification.md) に記録してください。

## GAS 単独バックエンドについて

GAS から Sheets 等をデータベースとして利用する実装は、このリポジトリにはありません。GAS だけでアプリ API とデータベースを構成する場合は、現在の Worker / D1 実装をそのまま置き換えられるとは限らず、認証、アクセス制御、同期の重複排除、同時更新、バックアップ、研究データ分離を含めた別途設計と移行が必要です。
