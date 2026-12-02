# Wishwell test model (ml/)

A first test of learning which shown ideas people keep, from the anonymous round log in the D1
database `wishwell-ideas`. Nothing in the app or the Worker uses it yet.

## Files

- `train.py`: builds the labels and features, runs the evaluation, and saves the model.
- `export_rules.mjs`: copies the app's rule-score inputs out of `app/index.html` into `rules.json`,
  so the baseline scores ideas the same way the app does. Rerun it after changing those rules:
  `node ml/export_rules.mjs` from the repo root.
- `model.json`: the logistic model (feature names, scaling, weights). Plain JSON, so the Worker or
  the app could score with it later without Python.
- `model_boosted.joblib`: the small gradient-boosted model (scikit-learn).
- `report.json`: the numbers from the last run.

No round data is kept in the repo, because the repo is public. The model files hold only weights and
tree splits. Idea popularity is a feature, but it is not stored: at scoring time it would come from
the live idea pool.

## Labels

- kept = 1, starred on the Rank list ("top") = 1 with double weight, cut = 0.
- "have" (they already own it) is left out, since it says nothing about taste.
- Ideas nobody touched, and lists where nothing was touched (like the 52 starter test rounds), are
  left out. Test runs (`"dry": true`) are never logged, so they never reach the data.
- Lists that are copies of another list are dropped, and lists with the same quiz answers count as
  one person. The evaluation holds out one person at a time, so a person's own picks never help
  score that person.

## Run it

Needs Python 3 with `scikit-learn` and `numpy` (`python3 -m pip install scikit-learn numpy`).

Export two files with the D1 console or `wrangler d1 execute wishwell-ideas --remote`, and keep them
outside the repo:

```sql
-- profiles.txt (one line per list)
SELECT DISTINCT substr(list_id,1,4)||'|'||for_who||'|'||age||'|'||lean||'|'||style||'|'||budget||'|'||ints||'|'||quiz||'|'||has_details
FROM rounds WHERE list_id IN (SELECT DISTINCT list_id FROM round_ideas WHERE outcome!='none');

-- rows.txt (one line per touched idea; "b" = tapped Buy or shared it, counted as a strong keep)
SELECT substr(list_id,1,4)||'|'||round||'|'||pos||'|'||category||'|'||substr(src,1,1)||'|'||lo||'|'||hi||'|'||
  (CASE WHEN buy_tap>0 OR share_tap>0 THEN 'b' ELSE substr(outcome,1,1) END)||'|'||title
FROM round_ideas WHERE outcome!='none' OR buy_tap>0 OR share_tap>0 ORDER BY list_id, round, pos;
```

Then:

```
python3 ml/train.py --rows ../data/rows.txt --profiles ../data/profiles.txt
```

## First run (Nov 28, 2026)

276 labeled ideas from 7 people (2 of them made 80% of the rows).

| method | AUC | top-3 hit rate |
|---|---|---|
| random | 0.51 | 0.48 |
| display order | 0.58 | 0.62 |
| current rules | 0.63 | 0.59 |
| logistic | 0.59 | 0.51 |
| boosted | 0.44 | 0.56 |

Neither model beats the current order or rules yet. The learning curve was still flat at about 220
training rows. Worth retrying at roughly 1,500 or more labeled ideas from 50 or more different people.

## Second run (Nov 29, 2026, about 8:50 PM ET)

840 labeled ideas from 52 people (56 lists; 137 "have" rows left out; 3 copy lists dropped). Lists
with a browser id from `list_source` are grouped by it (`--people`, lines of `list_id|vid`); only 4
lists had one yet, since visit steps started that evening. The rest are grouped by quiz answers.

| method | AUC | AUC per person | top-3 hit rate |
|---|---|---|---|
| random | 0.51 | 0.55 | 0.49 |
| display order | 0.52 | 0.55 | 0.55 |
| current rules | 0.58 | 0.59 | 0.51 |
| logistic | 0.62 | 0.61 | 0.54 |
| boosted | 0.63 | 0.57 | 0.52 |

The logistic model edges past the rules (about +0.04 AUC overall, +0.01 per person), and the learning
curve is still rising (0.55 at 25% of the data to 0.60 at 100%). Too small and too noisy to switch;
retry once most lists carry a browser id.

`python3 ml/train.py --rows rows.txt --profiles profiles.txt --people people.txt --out /some/dir`
(export people.txt with `SELECT list_id||'|'||vid FROM list_source;`). The model files in this folder
are still from the first run.

## Third run (Nov 30, 2026, about 10:50 AM ET)

948 labeled ideas from 57 people (61 lists; 157 "have" rows left out; 4 copy lists dropped). 23 lists
carry a browser id. The rule baseline now matches the site after the Nov 30 changes (`rules.json`
re-exported from the site's `app/index.html`: interests weigh 3, quiz pairs 2, learned category scores
in place of the old crowd nudges). The learned category scores were fit on this same log, so the rules
row is a little optimistic.

| method | AUC | AUC per person | top-3 hit rate |
|---|---|---|---|
| random | 0.50 | 0.52 | 0.46 |
| display order | 0.51 | 0.52 | 0.55 |
| current rules | 0.59 | 0.59 | 0.54 |
| logistic | 0.66 | 0.60 | 0.55 |
| boosted | 0.67 | 0.57 | 0.53 |

The logistic model now leads the rules by about 0.07 AUC overall but only 0.01 per person, and the
learning curve is still rising (0.55 at 25% to 0.59 at 100%). Not switched.

Rule variants on the same data (`--multi`, `--int-w`, `--quiz-w`):

| rule variant | AUC | AUC per person |
|---|---|---|
| bonus per extra match 0 | 0.595 | 0.604 |
| bonus 1 (live since Nov 30) | 0.593 | 0.593 |
| bonus 3 (before) | 0.591 | 0.588 |
| bonus 6 | 0.591 | 0.588 |
| old weights (interests 2, quiz 3) | 0.583 | 0.597 |

`node ml/export_rules.mjs <path to the site's app/index.html>` re-exports the rules; the model files
here are from this run, with the bonus at 1 (logistic 0.66, boosted 0.67 overall).

## Fourth run (Nov 30, afternoon): Buy taps and a phone model

Buy and share taps now count as keeps with triple weight (10 so far). `model_phone.json` is a small model that
uses only what differs between ideas in one round, so a phone can order a round with nothing to download.
961 rows, 59 people:

| method | AUC | top-3 hit | top-3 per person |
|---|---|---|---|
| rules | 0.587 | 0.511 | 0.517 |
| phone model | 0.591 | 0.484 | 0.502 |
| logistic | 0.640 | 0.520 | 0.504 |
| boosted | 0.650 | 0.507 | 0.505 |

No model beats the rules at picking a round's top 3 yet, so the live test waits for a retrain that does.

## History (since Dec 1, 2026)

Each run also writes `ml_run.sql`, one `INSERT` into the D1 table `ml_runs` (migration 0020). Run it on
the wishwell-ideas database to add the run to the history; the first four runs are backfilled there.
The nightly job writes the idea list size to `idea_counts` once a day.

## Live test (since Dec 1, 2026)

Each new website list (app and beta) is put at random in one half, saved as `rounds.arm`:
`m` = each round's ideas, after the proven keepers, ordered by `model_phone.json` (scored on the
device, same features as `PHONE` above); `r` = the rules' order; `''` = not in the test (older
lists, the Android app, beta rounds the phone matcher filled). Since this change, rounds are also
logged in display order, so `pos` is the place on screen. Compare the halves with:

```sql
SELECT r.arm, COUNT(DISTINCT r.list_id) AS lists, COUNT(*) AS shown,
  SUM(i.outcome IN ('kept','top')) AS kept, SUM(i.buy_tap>0 OR i.share_tap>0) AS buys,
  ROUND(100.0*SUM(i.outcome IN ('kept','top'))/COUNT(*),1) AS keep_pct,
  SUM(i.pos<3 AND i.outcome IN ('kept','top')) AS top3_kept
FROM rounds r JOIN round_ideas i ON i.list_id=r.list_id AND i.round=r.round
WHERE r.arm!='' GROUP BY r.arm;
```

To stop the test, remove the `mlOrder()` call in `getIdeas` (app and beta); the model weights are
copied into the pages as `MLP`, so a retrain needs them copied again.

## Fifth and sixth runs (Dec 2, 2026)

1,435 rows, 85 people, 91 lists (275 kept, 120 starred, 22 Buy/share, 1,018 cut). The sixth run adds the
sources k (proven keeper), p (saved pool idea) and w (wildcard), about 250 rows that had no source term.

| run | rules AUC | phone AUC | logistic AUC | rules top-3 | phone top-3 | logistic top-3 |
|---|---|---|---|---|---|---|
| fifth | 0.655 | 0.632 | 0.707 | 0.495 | 0.454 | 0.505 |
| sixth (new sources) | 0.655 | 0.645 | 0.715 | 0.495 | 0.460 | 0.502 |

The phone model still loses to the rules at a round's top 3, so neither run went live; the pages keep the
Nov 30 weights. The learning curve is flattening (logistic 0.575 at 25% to 0.598 at 100%), and most new
rows are cuts. To ship a model trained with the new sources, the pages' `mlScore` needs src=keeper, pool
and wild inputs in the same order as `PHONE`.
