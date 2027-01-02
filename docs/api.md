# API 仕様（追加・変更分）

共通: 応答は `{ok:true,data}` または `{ok:false,code,message}`。POST/PUT/DELETE は `X-CSRF` ヘッダ必須（bootstrap／verify で受け取る `csrf`）。Cookie は HttpOnly。以下は設計書第7版に沿って今回追加・変更したものだけ。

## 認証まわり
`/api/auth/email/start|verify`、`/api/auth/claim/start`、`/api/auth/school`、`/api/auth/link/register`、`/api/auth/claims`、`/api/auth/claims/:id/resolve`、`/api/auth/logout`。
Gemini案の `POST /api/auth/merge-temp` は作らず、設計書どおり **claims（候補提示→本人が選ぶ→resolve）** で統合する。

学校ChromebookのGAS中継では `/api/auth/school` に `Authorization: Bearer <Google ID token>` を付ける。直接接続クライアントとの互換性のため、JSON本文の `idToken` も受け入れる。

## POST /api/bootstrap（変更）
追加フィールド:
- `account`: `{ termsVersion, termsAt, researchConsent, consentAt, termsCurrent }`（規約が未同意、または生徒の研究協力回答が未記録なら確認画面を出す）
- `notices[]`: `{ id, title, body, importance:"normal"|"important", createdAt, read:boolean }`（重要が先頭）

## GET /api/notices
自分宛のお知らせ一覧（生徒10件、教員・管理者50件）。形式は bootstrap の `notices` と同じ。

## POST /api/notices/read
req `{ ids: string[] }`（最大20）→ `{ marked: n }`。自分の既読だけ保存（`notice_reads`）。

## POST /api/teacher/notices ／ PUT・DELETE /api/teacher/notices/:id
教員・管理者のみ。教員は自分のお知らせだけ編集・削除可。操作は監査ログに記録。
req `{ title(≤40), body(≤500), importance:"normal"|"important" }` → `{ id }`（DELETE は `{deleted:true}`）。

## 試験日程
ログインした生徒・教員・管理者のみ。`GET /api/exams` は `{ exams:[{ id, date, title, details, visibility }] }` を返し、全員向け共有日程と自分が所有する個人日程だけを含む。個人日程は教員・管理者にも返さない。
- `POST /api/exams`: `{ date:"YYYY-MM-DD", title(1〜80), details?(≤500), visibility:"shared"|"private" }` → `{ exam }`。共有日程は教員・管理者のみ、個人日程は本人のセッションIDで保存する。
- `PUT /api/exams/:id`: `{ date, title, details? }`。個人日程は本人のみ、共有日程は教員・管理者のみ変更可。
- `DELETE /api/exams/:id`: 同じ権限で削除。共有日程の登録・更新・削除は監査ログに記録する。
試験日程は研究用データとは別テーブルに保存し、研究データへは出力しない。

## POST /api/teacher/books/import
教員・管理者のみ。`{ mode:"preview"|"commit", book:{ id, subject, kind, title, items:[...] } }`。preview で差分を確認し、commit で保存する。番号のある項目は教科を問わず番号で照合し、問題文や補足情報の変更を削除扱いにせず学習状態を維持する。

## POST /api/me
req（いずれも任意）`{ nickname, rankOptIn, researchConsent, termsVersion }`
- ニックネーム: 12字以内。本名・学校番号・数字のみ・NGワードは `invalid`。
- ランキング参加はニックネーム必須。仮アカウントは参加不可。ニックネームを消すと参加もOFF。
- `termsVersion` を現行版で送ると規約同意（日時を記録）。`researchConsent` は任意で、撤回も可。
→ 更新後の `{ nickname, rankOptIn, account }`。

## DELETE /api/me
req `{ confirm:"削除" }`。生徒のみ。利用者の全データ（自作テストとその問題を含む）とセッションを即時削除し Cookie を消す。教員・管理者は 403。

## DELETE /api/progress
ログイン必須。自分の学習状態（`item_state`：進捗・苦手・再出題の種）を消す。端末側の進捗・星・未送信キューも学習履歴リセット時に消す。日次記録（`daily_log`）・研究用データ・同期の重複排除記録は消さない。

## POST /api/sync（変更）
`books.kind = 'my'` の自作テストに属する問題への解答イベントは `unknown_item`（400）で拒否する（端末内だけで記録し、ランキング・クラス集計・研究用データに入れない。6.5）。
イベントに任意の `seed`（整数 0〜2^32-1）と `setId`（64字以内）を追加。数学の誤答時に `item_state.err_seed` へ保存し、再出題で同じ数値を再現する。正解で消去。
研究協力に同意した生徒の初回解答（再出題を除く）は、`research_data(pid, set_id, phase, score, consent_at)` にも保存する。`phase` は解答方式（choice/typed/writing）で、同じ `(pid, set_id, phase)` は1行にまとめ、正解数を `score` に合算する。`event_id` の再送は重複排除され、二重に加算されない。

## GET /api/analytics/class（変更）
教員・管理者。クラス単位の集計のみ（個人は出さない・仮アカウントは除外）。
`[{ grade, klass, students, activeWeek, inactiveWeek, answersWeek, weakItems:[{subject,bookId,itemId,label,asked,wrongRate}] }]`
`weakItems` は教科ごとに誤答率の高い上位8件（出題5回以上）。

## GET /api/teacher/daily-activity
教員・管理者のみ。`date`（YYYY-MM-DD、UTC基準）・`grade`・`klass` は必須、`schoolNo` は任意。
指定クラスの在籍中の生徒ごとに、番号、日次合計、教材・教科別の解答方式別件数、初回正解数、解答時間（秒）を返す。学習記録がない生徒も含む。氏名・メールアドレスは返さない。閲覧は `teacher_daily_activity` として生徒ごとに監査ログへ記録する。
教材別記録は機能追加後に同期された解答から蓄積するため、それ以前の日は教材別の内訳を復元できない。解答時間は回答操作にかかった時間の合計で、問題を読む時間などを含む学習時間全体の測定値ではない。

## POST /api/export/research
管理者のみ・1日5回。req `{ format:"json"|"csv" }`。研究協力に同意した生徒だけを、HMAC-SHA256 の仮名ID（`pid`）に置き換えて出す。クラス・番号・氏名・メールは含まない。`RESEARCH_PID_KEY` 未設定時は 503。CSV は式注入対策済み。監査ログ `export_research`。

## 自作テスト（M3 / 設計書 6.5）
ログイン必須・ゲストは 403（一覧・詳細は未ログイン 401）。書き込みは `X-CSRF` 必須。
- `GET /api/my-tests`: 自分の自作テスト＋同じクラス／学年に共有されたテストの一覧（問題は含まない）。各要素は `{ id, title, emoji, hand, itemCount, scope:"self"|"class"|"grade", author, mine, createdAt, updatedAt }`。`author` は作成者のニックネームのみ（未設定は `名無し`、本名は使わない）。ゲストが作成したテストは含まない。
- `GET /api/my-tests/:id`: 問題付きの詳細 `{ test: { ...一覧の要素, items:[{ no, prompt, answer, example? }] } }`。作成者本人か、`scope` と `scope_target`（作成時のクラス・学年）が利用者と一致する場合だけ。それ以外は 404。
- `POST /api/my-tests`: `{ title(1〜30), emoji(1絵文字), hand:boolean, scope:"self"|"class"|"grade", items:[{ prompt, answer, example? }] }`（問題 1〜500件、各200文字以内、同じ問題と答えの重複不可）→ `{ test }`。クラス／学年共有は利用者にクラス／学年が登録されている必要がある（未登録は `scope_unavailable` 400）。1利用者30件まで。同じ利用者の間で絵文字（異体字セレクタの違いは無視）は重複不可（`emoji_in_use` 409）。作成者本人に `mine:true`。
- `PUT /api/my-tests/:id`: 作成者本人のみ。入力は `POST` と同じ。他人のものは 404。
- `DELETE /api/my-tests/:id`: 作成者本人のみ。問題も消す。他人のものは 404。
- `/api/bootstrap` の `books` と `/api/books/:id` も公開範囲を守る（`kind='my'` は bootstrap に出さず、`/api/books/:id` は本人／共有先以外 404、ゲスト 404）。
- 公開範囲を「自分のみ」に戻したり削除すると、共有先の一覧・詳細からも消える。

## DB / 環境
- マイグレーション `worker/migrations/0003_account_notices.sql`（`users.terms_version/terms_at`、`notices.importance/title/updated_at`、`notice_reads`）、`worker/migrations/0004_research_data.sql`（`research_data`）、`worker/migrations/0005_custom_tests.sql`（`books.emoji/hand/created_at/updated_at` と自作テスト用インデックス）、`worker/migrations/0006_daily_book_log.sql`（日別・教材別の学習記録）、`worker/migrations/0007_exam_events.sql`（共有・個人試験日程）。
- シークレット `RESEARCH_PID_KEY`（仮名化の鍵。他の鍵と別管理）。
- 数学の教材 `public/data/math.json`（`items.gen` にテンプレート JSON）。本番DBへは `scripts/seed.mjs` 相当で book と items を投入する（投入されていない項目は /api/sync が受け付けない）。
