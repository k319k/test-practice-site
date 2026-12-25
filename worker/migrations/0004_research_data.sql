CREATE TABLE IF NOT EXISTS research_data (
  pid TEXT NOT NULL,
  set_id TEXT NOT NULL,
  phase TEXT NOT NULL,
  score INTEGER NOT NULL,
  consent_at TEXT NOT NULL,
  UNIQUE(pid, set_id, phase)
);
