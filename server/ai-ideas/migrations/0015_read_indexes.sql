-- Fewer rows read (D1's free plan allows 5,000,000 a day): indexes for the queries that run often.
-- Gift map list and the laptop's work queue: ideas by how often they were shown.
CREATE INDEX IF NOT EXISTS ideas_shown ON ideas (shown DESC, kept DESC);
-- Crowd hints and the map's interest tags look ideas up by tag.
CREATE INDEX IF NOT EXISTS idea_tags_tag ON idea_tags (tag, n DESC);
-- Open gap words, biggest first.
CREATE INDEX IF NOT EXISTS finding_gaps_open ON finding_gaps (filled_day, n DESC, last_day DESC);
-- Newest gap ideas first.
CREATE INDEX IF NOT EXISTS gap_ideas_day ON gap_ideas (day DESC);
