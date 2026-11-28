-- Who wrote a gap_ideas row: "ai" (the nightly leftover-AI job) or "node:gap" / "node:fill" / "node:console" (Leo's laptop
-- helper through /node/ideas). Lets laptop ideas be reviewed or removed as a group.
ALTER TABLE gap_ideas ADD COLUMN src TEXT NOT NULL DEFAULT 'ai';
