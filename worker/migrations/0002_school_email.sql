-- 10.1: 学校アカウントの初回照合に使う名簿のメール。
-- メールそのものは保存せず、SHA-256 のハッシュだけを持つ（11.1 の最小化）。
ALTER TABLE users ADD COLUMN school_email_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_users_school_email ON users(school_email_hash);
