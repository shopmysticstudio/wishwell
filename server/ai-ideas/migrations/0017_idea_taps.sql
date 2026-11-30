-- Per-idea taps on the round log: which shown idea someone tapped Buy on, shared in their list, or compared prices for.
-- Each is 0 or 1 and, once 1, stays 1. Sent as a fifth number on each "out" update (bits: 1 Buy, 2 shared, 4 Compare prices).
-- shared means the idea was circled and on the list when they tapped Copy link or Copy as text.
-- Signals from actions, not ratings (Leo, 2026-11-29: ignore ratings). Same anonymous list id as before; nothing new about the person.
ALTER TABLE round_ideas ADD COLUMN buy_tap INTEGER NOT NULL DEFAULT 0;
ALTER TABLE round_ideas ADD COLUMN share_tap INTEGER NOT NULL DEFAULT 0;
ALTER TABLE round_ideas ADD COLUMN cmp_tap INTEGER NOT NULL DEFAULT 0;

-- Taps by source: SELECT src, COUNT(*) AS shown, SUM(buy_tap) AS buy, SUM(share_tap) AS shared, SUM(cmp_tap) AS compared FROM round_ideas GROUP BY src;
