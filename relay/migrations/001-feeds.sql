-- One-time conversion of a relay database made before feeds (2026-12-19).
--   npx wrangler d1 execute herald --remote --file=migrations/001-feeds.sql
-- Every existing entry goes to the home feed, named here: change 'paladins' if your first FEEDS
-- name differs. The DEFAULT keeps a relay that is still running the old code working until the
-- new code is deployed a moment later.

ALTER TABLE members ADD COLUMN feeds TEXT;

CREATE TABLE entries_new (
  feed TEXT NOT NULL DEFAULT 'paladins',
  member_id INTEGER NOT NULL,
  id TEXT NOT NULL,
  t INTEGER NOT NULL,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  rolled_up INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (feed, member_id, id)
);

INSERT INTO entries_new (feed, member_id, id, t, kind, data, received_at, rolled_up)
  SELECT 'paladins', member_id, id, t, kind, data, received_at, rolled_up FROM entries;

DROP TABLE entries;
ALTER TABLE entries_new RENAME TO entries;

CREATE INDEX IF NOT EXISTS entries_pending ON entries (feed, rolled_up, t);
CREATE INDEX IF NOT EXISTS entries_received ON entries (received_at);
CREATE INDEX IF NOT EXISTS entries_id ON entries (feed, id);

-- Recaps are now remembered per feed.
INSERT OR IGNORE INTO state (key, value) SELECT 'last_recap:paladins', value FROM state WHERE key = 'last_recap';
