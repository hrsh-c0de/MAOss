-- v20: conversations (chats) that runs can be started inside, and the
-- conversation link on runs.
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- Runs created before this migration have no conversation; add the column
-- only if it is missing (SQLite has no ADD COLUMN IF NOT EXISTS).
