-- B's Bagels inventory — database tables.
-- Every record the app knows about lives in `records` as a JSON document.
-- Every change to a record is written to `changes` at the same moment; that
-- table IS the audit log (who, what, when, before, after).

CREATE TABLE IF NOT EXISTS records (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL,
  location_id TEXT,
  month_key   TEXT,
  data        TEXT NOT NULL,
  version     INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  sample      INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT
);
CREATE INDEX IF NOT EXISTS records_version ON records (version);
CREATE INDEX IF NOT EXISTS records_type ON records (type, location_id);

CREATE TABLE IF NOT EXISTS changes (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  mutation_id TEXT UNIQUE,
  record_id   TEXT NOT NULL,
  record_type TEXT NOT NULL,
  location_id TEXT,
  staff_id    TEXT,
  device_id   TEXT,
  action      TEXT NOT NULL,
  summary     TEXT,
  before_data TEXT,
  after_data  TEXT,
  client_at   TEXT,
  server_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS changes_record ON changes (record_id, seq);
CREATE INDEX IF NOT EXISTS changes_location ON changes (location_id, seq);
CREATE INDEX IF NOT EXISTS changes_staff ON changes (staff_id, seq);

CREATE TABLE IF NOT EXISTS auth_staff (
  staff_id     TEXT PRIMARY KEY,
  pin_hash     TEXT NOT NULL,
  pin_salt     TEXT NOT NULL,
  failed       INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER
);

CREATE TABLE IF NOT EXISTS devices (
  id          TEXT PRIMARY KEY,
  location_id TEXT NOT NULL,
  name        TEXT,
  created_at  TEXT NOT NULL,
  created_by  TEXT,
  last_seen   TEXT,
  revoked     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
