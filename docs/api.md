# API 仕様（追加・変更分）

共通: 応答は `{ok:true,data}` または `{ok:false,code,message}`。POST/PUT/DELETE は `X-CSRF` ヘッダ必須（bootstrap／verify で受け取る `csrf`）。Cookie は HttpOnly。以下は設計書第7版に沿って今回追加・変更したものだけ。

## 認証まわり（既存・変更なし）
`/api/auth/email/start|verify`、`/api/auth/claim/start`、`/api/auth/school`、`/api/auth/link/register`、`/api/auth/claims`、`/api/auth/claims/:id/resolve`、`/api/auth/logout`。
Gemini案の `POST /api/auth/merge-temp` は作らず、設計書どおり **claims（候補提示→本人が選ぶ→resolve）** で統合する。

## POST /api/bootstrap（変更）
追加フィールド:
- `account`: `{ termsVersion, termsAt, researchConsent, consentAt, termsCurrent }`（`termsCurrent=false` なら同意画面を出す）
- `notices[]`: `{ id, title, body, importance:"normal"|"important", createdAt, read:boolean }`（重要が先頭）

## GET /api/notices
自分宛のお知らせ一覧（生徒10件、教員・管理者50件）。形式は bootstrap の `notices` と同じ。

## POST /api/notices/read
req `{ ids: string[] }`（最大20）→ `{ marked: n }`。自分の既読だけ保存（`notice_reads`）。

## POST /api/teacher/notices ／ PUT・DELETE /api/teacher/notices/:id
教員・管理者のみ。教員は自分のお知らせだけ編集・削除可。操作は監査ログに記録。
req `{ title(≤40), body(≤500), importance:"normal"|"important" }` → `{ id }`（DELETE は `{deleted:true}`）。

## POST /api/me
req（いずれも任意）`{ nickname, rankOptIn, researchConsent, termsVersion }`
- ニックネーム: 12字以内。本名・学校番号・数字のみ・NGワードは `invalid`。
- ランキング参加はニックネーム必須。仮アカウントは参加不可。ニックネームを消すと参加もOFF。
- `termsVersion` を現行版で送ると規約同意（日時を記録）。`researchConsent` は任意で、撤回も可。
→ 更新後の `{ nickname, rankOptIn, account }`。

## DELETE /api/me
req `{ confirm:"削除" }`。生徒のみ。利用者の全データとセッションを即時削除し Cookie を消す。教員・管理者は 403。

## POST /api/sync（変更）
イベントに任意の `seed`（整数 0〜2^32-1）と `setId`（64字以内）を追加。数学の誤答時に `item_state.err_seed` へ保存し、再出題で同じ数値を再現する。正解で消去。
研究協力に同意した生徒の初回解答（再出題を除く）は、`research_data(pid, set_id, phase, score, consent_at)` にも保存する。`phase` は解答方式（choice/typed/writing）で、同じ `(pid, set_id, phase)` は1行にまとめ、正解数を `score` に合算する。`event_id` の再送は重複排除され、二重に加算されない。

## GET /api/analytics/class（変更）
教員・管理者。クラス単位の集計のみ（個人は出さない・仮アカウントは除外）。
`[{ grade, klass, students, activeWeek, inactiveWeek, answersWeek, weakItems:[{subject,bookId,itemId,label,asked,wrongRate}] }]`
`weakItems` は教科ごとに誤答率の高い上位8件（出題5回以上）。

## POST /api/export/research
管理者のみ・1日5回。req `{ format:"json"|"csv" }`。研究協力に同意した生徒だけを、HMAC-SHA256 の仮名ID（`pid`）に置き換えて出す。クラス・番号・氏名・メールは含まない。`RESEARCH_PID_KEY` 未設定時は 503。CSV は式注入対策済み。監査ログ `export_research`。

## DB / 環境
- マイグレーション `worker/migrations/0003_account_notices.sql`（`users.terms_version/terms_at`、`notices.importance/title/updated_at`、`notice_reads`）、`worker/migrations/0004_research_data.sql`（`research_data`）。
- シークレット `RESEARCH_PID_KEY`（仮名化の鍵。他の鍵と別管理）。
- 数学の教材 `public/data/math.json`（`items.gen` にテンプレート JSON）。本番DBへは `scripts/seed.mjs` 相当で book と items を投入する（投入されていない項目は /api/sync が受け付けない）。
