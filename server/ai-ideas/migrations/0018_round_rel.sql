-- Who a list is for, when it is for someone else (dad, mom, partner, brother, sister, friend, coworker, grandparent, kid).
-- Picked in a new quiz step (data review, Nov 30) so men's lists and other relationships can be ranked and checked.
-- Empty for your own list or when the step was skipped. Nothing new about the person using the app.
ALTER TABLE rounds ADD COLUMN rel TEXT NOT NULL DEFAULT '';

-- Keep rate by relationship: SELECT r.rel, COUNT(*) AS shown, SUM(i.outcome IN ('kept','top')) AS kept FROM round_ideas i JOIN rounds r ON r.list_id = i.list_id AND r.round = i.round WHERE r.backfill = 0 GROUP BY r.rel;
