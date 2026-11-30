-- Gift map scores from browsers: one vote per idea per browser (voter = hash of network and device id).
-- A score goes into idea_factors (model 'phones') once 2 browsers agree. The Worker also makes this table on first use.
CREATE TABLE IF NOT EXISTS map_votes (key TEXT NOT NULL, voter TEXT NOT NULL, f TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (key, voter));
