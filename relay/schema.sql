-- Herald relay database (Cloudflare D1).
-- A database made before feeds (2026-12-19) is converted with migrations/001-feeds.sql.

CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,   -- SHA-256 of the member's key; the key itself is never stored
  created_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  feeds TEXT                       -- companion-app members: the feeds their entries go to ("a,b"); empty = home feed
);

-- One row per entry per feed (see src/feeds.js): an entry can be in two feeds, never twice in one.
CREATE TABLE IF NOT EXISTS entries (
  feed TEXT NOT NULL,              -- which Discord server's feed it posts to
  member_id INTEGER NOT NULL,
  id TEXT NOT NULL,                -- Herald's own entry ID
  t INTEGER NOT NULL,              -- when it happened (unix seconds)
  kind TEXT NOT NULL,
  data TEXT NOT NULL,              -- the cleaned entry as JSON
  received_at INTEGER NOT NULL,
  rolled_up INTEGER NOT NULL DEFAULT 0,  -- 1 once posted in a roll-up (or too old to announce)
  PRIMARY KEY (feed, member_id, id)
);

CREATE INDEX IF NOT EXISTS entries_pending ON entries (feed, rolled_up, t);
CREATE INDEX IF NOT EXISTS entries_received ON entries (received_at);

CREATE TABLE IF NOT EXISTS state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- An entry pasted with /heraldupdate and the same entry from the companion app share one ID;
-- the relay checks this index so it posts once per feed.
CREATE INDEX IF NOT EXISTS entries_id ON entries (feed, id);
