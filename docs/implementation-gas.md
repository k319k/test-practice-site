# Google Apps Script（GAS）側の実装・設定

## GAS の役割

学校 Chromebook では、GAS の HtmlService が画面を配信し、画面からのAPI呼び出しをGASがCloudflare Workerへ中継します。ブラウザーから `APP_URL` へ直接接続することはありません。D1を含む認証・権限・学習データの処理は引き続きWorkerが担当します。

```text
Chromebook のブラウザー
  └─ GAS HtmlService（Index.html）
       ├─ APP_URL/gas-app/index.html と単一バンドルをGASが取得してインライン配信
       └─ google.script.run.call(path, request)
            └─ GAS UrlFetchApp.fetch(APP_URL + path, ...)
                 ├─ /api/auth/school: 共有秘密とアクセス中の学校メールを /api/auth/gas へ送信
                 │   （BRIDGE_SECRET 未設定時のみ IDトークンを Bearer で送信）
                 ├─ APIセッションCookieをGASユーザー単位で中継
                 └─ Workerが認証・権限確認・D1アクセス
```

[`../vite.gas.config.mts`](../vite.gas.config.mts) はアプリをGAS配信用の単一JavaScript・CSSバンドルとしてビルドし、`public/gas-app/` に出力します。`npm run build` と `npm run deploy` はこのビルドを実行するため、Cloudflareへデプロイする静的資産に `/gas-app/index.html` が含まれます。[`../apps-script/Code.gs`](../apps-script/Code.gs) はこのHTMLと同一オリジンのバンドル資産をGASサーバー側で取得し、HTMLへインライン化します。APIのパスは `/api/` に限定し、Workerの応答本文とHTTPステータスをブラウザーへ返します。IDトークンはブラウザーに返さず、`/api/auth/school` の `Authorization` ヘッダーにだけ付けます。Workerが発行したセッションCookieは、実行ユーザーを「自分」にしたデプロイでも全員で共有されないよう、アクセス中の学校メールの SHA-256 ごとにキーを分けて `ScriptProperties` に保持し、次の中継要求に使います（旧バージョンの共有キーは使いません）。

GAS上ではアプリ画面の切替にブラウザー履歴を書き換えません。これにより、`script.google.com` のウェブアプリURLを `/setup` などに誤って置き換えることを防ぎます。

Cloudflare Web Analytics の beacon など、APP_URL と違う配信元の資産は取得も読み込みもせずタグごと外します。module スクリプトは `type="module"` のままインライン化し、`#root` ができる前に実行されないようにします。

[`../apps-script/Index.html`](../apps-script/Index.html) はGASが取得・インライン化したHTMLをそのまま配信します。外部ページのiframeは使いません。画面側は [`../src/lib/api.ts`](../src/lib/api.ts) のGAS判定によりAPIの `fetch` を使わず、`google.script.run` で中継を呼びます。教材JSONもビルド時に画面へ含めるため、ブラウザーからの `/data/*.json` 取得はありません。

## Apps Script プロジェクトの準備

1. Apps Script で新しいプロジェクトを作成します。
2. このリポジトリの `apps-script/Code.gs` をスクリプトファイルとして、`apps-script/Index.html` を HTML ファイルとして追加します。HTML ファイル名は `Index` にします。
3. **プロジェクトの設定 → スクリプト プロパティ**に `APP_URL` を追加し、CloudflareサイトのルートHTTPS URL（例：`https://inkstudy.app`）を設定します。パス・クエリ・フラグメントは指定しません。
4. **プロジェクトの設定 → スクリプト プロパティ**に `BRIDGE_SECRET` を追加し、Worker のシークレット `GAS_BRIDGE_SECRET` と同じ長いランダム文字列を設定します。これにより、利用者ごとの OAuth 同意画面（「Google で確認されていません」の警告）を出さずにログインできます。
5. プロジェクトの設定で「`appsscript.json` マニフェスト ファイルをエディタで表示する」を有効にし、`apps-script/appsscript.json` の内容を貼り付けます。`oauthScopes` に `openid`・`userinfo.email`・`script.external_request` を明示します（`openid` は `BRIDGE_SECRET` 未設定時の IDトークン方式フォールバック用）。`webapp` は実行ユーザー「自分（スクリプト所有者）」、アクセス範囲「ドメイン内」です。所有者と利用者が同じ学校ドメインなので、利用者側の承認は不要です。
6. Apps Script の `UrlFetchApp` と `Session.getActiveUser().getEmail()` に必要な承認を所有者が1回行います。マニフェスト変更後は新しいバージョンとして再デプロイします。
7. ウェブアプリとしてデプロイします。実行ユーザーは「自分」、アクセスできるユーザーは「学校ドメイン内」に限定します。`BRIDGE_SECRET` が未設定のときは、アクセス中のユーザーと実効ユーザーが同じ場合（実行ユーザー「アクセスしているユーザー」か、所有者本人）だけ IDトークン方式で動作します。実行ユーザーが「自分」のまま `BRIDGE_SECRET` が無い場合、全員が所有者の IDトークンでログインしてしまうため、自動ログインはエラーで止まります。
8. Chromebook では通常のCloudflare URLではなく、デプロイしたGASウェブアプリURLを開きます。

GASの公開範囲は学校のGoogle Workspace管理者のポリシーに従ってください。広く公開したり、信頼できないサイトを `APP_URL` に設定したりしないでください。APIセッションCookieはアクセス中の学校メールごとに分けて保存されます。スクリプト所有者が同じ学校ドメインのアカウントである必要があります（別ドメインだと `Session.getActiveUser().getEmail()` が空になり、ログインできません）。

## Cloudflare 側で必要な設定

GASが発行するトークンを受け入れるにはWorker側も設定します。

- `GOOGLE_CLIENT_ID`: 受け取るIDトークンの audience (`aud`) と一致させます。
- `SCHOOL_DOMAIN`: 許可する学校ドメインを設定します。
- `GOOGLE_JWKS_URL`: 必要な場合のみGoogleの公開鍵URLを上書きします。未設定時はWorkerの既定値を使います。
- `GAS_BRIDGE_SECRET`: GAS の `BRIDGE_SECRET` と同じ共有秘密。設定時、GAS は `POST /api/auth/gas` に `X-GAS-Secret` ヘッダーと `{"email":"学校メール"}` を送り、Worker が学校ドメインと名簿を確認してセッションを発行します。ブラウザーからは呼べません。
- `/api/auth/school` は `Authorization: Bearer <ID token>` を検証します（`BRIDGE_SECRET` 未設定時のフォールバック）。従来の直接接続クライアントとの互換性のため、JSON本文の `idToken` も受け入れます。

変数の配置・管理方法は [`implementation-cloudflare.md`](./implementation-cloudflare.md) の「Cloudflare の設定値」を参照してください。トークン検証を無効化したり、学校ドメインの確認を省略したりして動作確認を通すのではなく、両側の設定を一致させます。

## 確認手順と制限

1. GASのウェブアプリURLを学校アカウントで開き、画面・スタイル・教材が表示されることを確認します。
2. ブラウザーのネットワーク記録で、画面表示後にCloudflareの画面資産や `/data/*.json` へ直接要求していないことを確認します。API要求は `google.script.run` からGASを経由します。
3. Workerの `GOOGLE_CLIENT_ID` と `SCHOOL_DOMAIN` を設定した対象環境でログインし、D1の名簿アカウントと正しく対応することを確認します。
4. APIのログイン・ログアウト後も、中継Cookieがユーザー間で共有されず、再読み込み後にセッションが正しく使われることを確認します。
5. 通常のCloudflare URLを直接開いた場合は、従来どおり同一オリジンのAPI通信が動作することを確認します。

ローカルのAPIテストだけでは、Google Workspaceの実アカウント、GASのデプロイ設定、学校ネットワークでの表示・IDトークン取得は検証できません。実アカウントによる確認結果とデプロイ版を [`verification.md`](./verification.md) に記録してください。

## GAS 単独バックエンドについて

GASからSheets等をデータベースとして利用する実装は、このリポジトリにはありません。GASだけでアプリAPIとデータベースを構成する場合は、現在のWorker / D1実装をそのまま置き換えられるとは限らず、認証、アクセス制御、同期の重複排除、同時更新、バックアップ、研究データ分離を含めた別途設計と移行が必要です。
