-- 利用規約の同意記録（版と日時）。研究への同意は research_consent / consent_at（11.5）で別に持つ。
ALTER TABLE users ADD COLUMN terms_version TEXT;
ALTER TABLE users ADD COLUMN terms_at TEXT;
-- お知らせの重要度・題名・編集日時
ALTER TABLE notices ADD COLUMN importance TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE notices ADD COLUMN title TEXT;
ALTER TABLE notices ADD COLUMN updated_at TEXT;
-- お知らせの既読（利用者ごと）
CREATE TABLE IF NOT EXISTS notice_reads (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notice_id TEXT NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL,
  PRIMARY KEY (user_id, notice_id)
);
