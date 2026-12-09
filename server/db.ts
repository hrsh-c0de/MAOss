// SQLite storage (bun:sqlite, file-based — no external database needed).
// Same tables as the original Muse app (runs / run_steps / run_messages),
// plus runs.attachment_data, which holds an attached image/PDF as base64
// so the run view can preview it without a blob store.

import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const dbPath = process.env.DATABASE_PATH ?? "./data/orchestra.db";
mkdirSync(dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER,
  task_text TEXT NOT NULL,
  example_key TEXT,
  dataset_csv TEXT,
  context_text TEXT,
  attachment_name TEXT,
  attachment_kind TEXT,
  attachment_text TEXT,
  attachment_data TEXT,
  attachment_mime TEXT,
  status TEXT NOT NULL DEFAULT 'planning',
  plan_json TEXT,
  final_json TEXT,
  error TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS run_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  agent TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  output_json TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  finished_at INTEGER,
  duration_ms INTEGER
);
CREATE TABLE IF NOT EXISTS run_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  step_id INTEGER,
  sender TEXT NOT NULL,
  receiver TEXT NOT NULL,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  identifier TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  name TEXT,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);
CREATE TABLE IF NOT EXISTS otp_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  identifier TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed INTEGER NOT NULL DEFAULT 0,
  delivery_status TEXT,
  delivery_channel TEXT,
  delivery_note TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  account_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_steps_run ON run_steps(run_id, seq);
CREATE INDEX IF NOT EXISTS idx_messages_run ON run_messages(run_id, id);
`);
// v20: runs belong to a conversation (chat). Add the column on old DBs.
try {
  const cols = db.query("PRAGMA table_info(runs)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "conversation_id")) {
    db.exec("ALTER TABLE runs ADD COLUMN conversation_id INTEGER");
  }
} catch {
  /* first run creates the table fresh — column is added in the CREATE below */
}


// v30: OTP delivery tracking columns on databases created before v30.
try {
  const cols = db.query("PRAGMA table_info(otp_codes)").all() as { name: string }[];
  for (const col of ["delivery_status", "delivery_channel", "delivery_note"]) {
    if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE otp_codes ADD COLUMN ${col} TEXT`);
  }
} catch {
  /* first run creates the table fresh with the columns above */
}
