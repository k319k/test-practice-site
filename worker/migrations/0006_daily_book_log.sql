CREATE TABLE daily_book_log (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  cnt_self INTEGER NOT NULL DEFAULT 0,
  cnt_choice INTEGER NOT NULL DEFAULT 0,
  cnt_typed INTEGER NOT NULL DEFAULT 0,
  cnt_ranked INTEGER NOT NULL DEFAULT 0,
  study_sec INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, date, book_id)
);
CREATE INDEX idx_daily_book_log_date ON daily_book_log(date, user_id);
