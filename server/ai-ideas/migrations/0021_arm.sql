-- Live test (Dec 1, 2026): which half a website list is in. "m" = ideas ordered by the learned phone model
-- (ml/model_phone.json), "r" = the rules' order, "" = not in the test (older lists, the Android app, beta rounds the
-- phone matcher filled).
ALTER TABLE rounds ADD COLUMN arm TEXT NOT NULL DEFAULT '';
