-- Visit funnel (website only). One row per browser that passed the age check with sharing on.
-- vid is a random id made in the browser for this alone (localStorage "wishwell-fv"); it is not the browser id
-- used for free rounds, a license key, an email, a name or an internet address. Nothing is sent by test runs.
-- src: where the browser first came from: utm_source if the link had one, else a name for the referring site
-- (reddit, instagram, facebook, x, tiktok, youtube, pinterest, google, search, discord, github), else that
-- site's domain, else direct (no referrer: typed, bookmarked, or many phone apps' built-in browsers).
-- Step flags are 0 or 1. stage/last_step: the furthest step in this order: landed 1, started 2, round1 3,
-- rated 4, kept 5, round2 6, shared 7, buy_tap 8, pass_tap 9. secs: rough total seconds the app was on screen.
CREATE TABLE IF NOT EXISTS web_visitors (
  vid TEXT PRIMARY KEY,
  first_day TEXT NOT NULL, first_hour INTEGER NOT NULL,   -- US Eastern
  last_day TEXT NOT NULL,
  src TEXT NOT NULL DEFAULT 'direct', ref TEXT NOT NULL DEFAULT '',
  utm_source TEXT NOT NULL DEFAULT '', utm_medium TEXT NOT NULL DEFAULT '', utm_campaign TEXT NOT NULL DEFAULT '',
  dev TEXT NOT NULL DEFAULT 'desktop',                   -- phone or desktop (app: phone or tablet)
  surface TEXT NOT NULL DEFAULT 'web',                   -- web or beta
  visits INTEGER NOT NULL DEFAULT 0, lists INTEGER NOT NULL DEFAULT 0,
  landed INTEGER NOT NULL DEFAULT 0, started INTEGER NOT NULL DEFAULT 0, round1 INTEGER NOT NULL DEFAULT 0,
  rated INTEGER NOT NULL DEFAULT 0, kept INTEGER NOT NULL DEFAULT 0, round2 INTEGER NOT NULL DEFAULT 0,
  shared INTEGER NOT NULL DEFAULT 0, buy_tap INTEGER NOT NULL DEFAULT 0, pass_tap INTEGER NOT NULL DEFAULT 0,
  stage INTEGER NOT NULL DEFAULT 0, last_step TEXT NOT NULL DEFAULT '',
  secs INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS web_visitors_src ON web_visitors (src, first_day);
-- One row per list (same list_id as rounds and round_ideas), with the source of the browser that made it.
CREATE TABLE IF NOT EXISTS list_source (
  list_id TEXT PRIMARY KEY, vid TEXT NOT NULL,
  day TEXT NOT NULL, hour INTEGER NOT NULL,              -- US Eastern, when the list was started
  src TEXT NOT NULL DEFAULT 'direct', ref TEXT NOT NULL DEFAULT '',
  utm_source TEXT NOT NULL DEFAULT '', utm_medium TEXT NOT NULL DEFAULT '', utm_campaign TEXT NOT NULL DEFAULT '',
  surface TEXT NOT NULL DEFAULT 'web'
);
CREATE INDEX IF NOT EXISTS list_source_vid ON list_source (vid);

-- Funnel per source:
-- SELECT src, COUNT(*) AS browsers, SUM(landed) AS landed, SUM(started) AS started, SUM(round1) AS round1, SUM(rated) AS rated,
--   SUM(kept) AS kept, SUM(round2) AS round2, SUM(shared) AS shared, SUM(buy_tap) AS buy, SUM(pass_tap) AS pass,
--   ROUND(AVG(secs) / 60.0, 1) AS avg_minutes FROM web_visitors GROUP BY src ORDER BY browsers DESC;
-- Where people stop: SELECT src, last_step, COUNT(*) FROM web_visitors GROUP BY src, last_step ORDER BY src, COUNT(*) DESC;
-- Rounds and picks by source: SELECT s.src, i.outcome, COUNT(*) FROM list_source s JOIN round_ideas i ON i.list_id = s.list_id GROUP BY s.src, i.outcome;
