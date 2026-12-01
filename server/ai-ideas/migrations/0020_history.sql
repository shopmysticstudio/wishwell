-- History for the analytics channel (Dec 1, 2026).
-- ml_runs: one row per training run of ml/train.py (written by hand from ml_run.sql, which train.py makes).
--   at: run time (UTC ISO); labels: labeled ideas used; people; lists (NULL when not recorded);
--   *_auc: AUC over all ideas; *_auc_pp: mean AUC per person (NULL when not recorded);
--   *_top3: share of a round's top 3 picked right; model = the logistic model, phone = the phone model.
CREATE TABLE IF NOT EXISTS ml_runs (at TEXT PRIMARY KEY, labels INTEGER NOT NULL, people INTEGER NOT NULL,
  lists INTEGER, rules_auc REAL, rules_auc_pp REAL, rules_top3 REAL, model_auc REAL, model_auc_pp REAL,
  model_top3 REAL, phone_auc REAL, phone_top3 REAL, note TEXT NOT NULL DEFAULT '');
-- idea_counts: idea list size, one row per UTC day, written by the nightly job (23:25 UTC) after it adds ideas.
--   pool: AI ideas in the shared pool (ideas); gap: ideas the nightly gap job wrote (gap_ideas);
--   seed: built-in starter ideas in the Worker (SEED_ROWS); total: pool + gap + seed;
--   mapped: ideas with a gift map place (idea_factors). Days before Dec 1 are backfilled from first_day/day.
CREATE TABLE IF NOT EXISTS idea_counts (day TEXT PRIMARY KEY, pool INTEGER NOT NULL, gap INTEGER NOT NULL,
  seed INTEGER NOT NULL, total INTEGER NOT NULL, mapped INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL);
