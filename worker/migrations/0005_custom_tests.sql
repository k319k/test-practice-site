-- 自作テストの共有（設計書 6.5 / 8.2）。
-- 自作テストは books(kind='my') + items として保存し、scope（self/class/grade）と
-- scope_target（対象のクラス・学年）で公開範囲を決める。
ALTER TABLE books ADD COLUMN emoji TEXT;
ALTER TABLE books ADD COLUMN hand INTEGER NOT NULL DEFAULT 0;
ALTER TABLE books ADD COLUMN created_at TEXT;
ALTER TABLE books ADD COLUMN updated_at TEXT;
CREATE INDEX IF NOT EXISTS ix_books_owner_my ON books(owner_id, kind);
CREATE INDEX IF NOT EXISTS ix_books_scope_my ON books(kind, scope, scope_target);
