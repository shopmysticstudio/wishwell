-- Launch fixes (Dec 15, 2026). Only new tables and indexes; safe to run again on a database that has data.
-- The Worker keeps working before this is applied (it falls back to the old way where a table is missing).

-- Holiday Pass devices (was a list in KV, read then written): one row per key and device, both hashes
-- (key_hash: fingerprint of the license key; device: first 24 hex of the device id's hash). A key works on
-- PASS_DEVICES devices; the Worker adds one only while the key has fewer, in one statement.
CREATE TABLE IF NOT EXISTS pass_devices (key_hash TEXT NOT NULL, device TEXT NOT NULL, added TEXT NOT NULL DEFAULT '', UNIQUE (key_hash, device));

-- What each step of the nightly job (cron) did: one row per step a night, ok 1 or 0, with its result or
-- error (cut to 300 characters). A night skipped past a daily stop still writes a "run" row.
CREATE TABLE IF NOT EXISTS night_log (day TEXT NOT NULL, step TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS night_log_day ON night_log (day);
