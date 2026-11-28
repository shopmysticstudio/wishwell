"""Gift map scores for every starter idea, made once at release time on a computer (no AI service calls).

Trains a small ridge regression from the on-device embedder's vector (the same model and centering the app
uses) plus rough word features to the AI service's scores in pool.json, then predicts the five factors, the
age fit and the interests for every starter idea that the AI hasn't scored. Writes app/map/bankf.json.

  python3 scripts/bank-factors.py pool/pool.json ../app/index.html ../app/map/bankf.json
"""
import json, re, sys, numpy as np
from mediapipe.tasks.python.text import text_embedder
from mediapipe.tasks.python.core.base_options import BaseOptions

pool_path, index_path, out_path = sys.argv[1:4]
here = __file__.rsplit("/", 2)[0]
emb = text_embedder.TextEmbedder.create_from_options(text_embedder.TextEmbedderOptions(
    base_options=BaseOptions(model_asset_path=here + "/android/app/src/main/assets/models/use.tflite"), l2_normalize=True))
# The same centering the phone uses, read from the plugin so there is one copy.
_java = open(here + "/android/app/src/main/java/com/shopmysticstudio/wishwell/WishwellNativePlugin.java").read()
MEAN = np.array([float(x.rstrip("f")) for x in re.search(r"float\[\] MEAN = \{([^}]*)\}", _java).group(1).split(",")], dtype=np.float32)
def vec(t):
    x = np.array(emb.embed(t).embeddings[0].embedding, dtype=np.float32) - MEAN
    return x / (np.linalg.norm(x) or 1)
key = lambda t: re.sub(r"[^a-z0-9]+", " ", str(t).lower()).strip()[:80]
INTS = ["Tech", "Gaming", "Making", "Art", "Music", "Sports", "Outdoors", "Space and science", "Books", "Cooking", "Style", "Room setup", "Cars", "Pets", "Puzzles", "Beauty", "Jewelry", "Travel", "Movies and shows", "Crafts", "Coffee and tea", "Self-care", "Friends and parties"]
CAT_INT = {"Tech": "Tech", "Gaming": "Gaming", "Making": "Making", "Art": "Art", "Music": "Music", "Sports": "Sports", "Outdoors": "Outdoors", "Science": "Space and science", "Books": "Books", "Food": "Cooking", "Style": "Style", "Room": "Room setup", "Beauty": "Beauty", "Experiences": "Travel"}
FAC = ["hands", "social", "lasting", "outdoor", "skill"]
CATS = ["Tech", "Gaming", "Making", "Art", "Music", "Sports", "Outdoors", "Science", "Books", "Food", "Style", "Room", "Experiences", "Beauty", "Other"]

def words(t, c, tags):
    w = (t + " " + (tags or "")).lower(); h = lambda r: 1.0 if re.search(r, w) else 0.0
    return [h(r"kit|build|diy|make|craft|lego|model|knit|paint|draw|sew|solder|garden|cook|bake|brew|carv|print"),
            h(r"game|party|board|cards|couple|family|group|friends|tickets|class|duo|picnic"),
            h(r"snack|candy|chocolate|coffee|\btea\b|candle|bath|soap|treat|sauce|jerky|cookie|subscription|tickets|class|experience|lesson|refill|bomb"),
            h(r"hike|hiking|camp|bike|garden|beach|trail|fishing|tent|ski|kayak|outdoor"),
            h(r"pro\b|advanced|expert|instrument|guitar|drone|telescope|ukulele|piano|violin|camera"),
            h(r"\bkids?\b|toddler|plush|\btoy\b")] + [1.0 if c == x else 0.0 for x in CATS]

d = json.load(open(pool_path)); F = d["f"]
cat_of = {p["k"]: p["c"] for p in d.get("pool", [])}
html = open(index_path, encoding="utf8").read()
m = re.search(r"const BANK=\[\n([\s\S]*?)\n\];", html)
bank = json.loads("[" + re.sub(r",\s*$", "", m.group(1)) + "]")
for b in bank: cat_of.setdefault(key(b[0]), b[1])

keys = [k for k in F if all(f in F[k] for f in FAC) and len(F[k].get("age", [])) == 3]
def feats(t, c, tags): return np.concatenate([vec(t), 0.3 * np.array(words(t, c, tags), dtype=np.float32), [1.0]])
X = np.stack([feats(k, cat_of.get(k, "Other"), "") for k in keys])
Y = np.array([[F[k][f] for f in FAC] + F[k]["age"] + [1.0 if i in F[k].get("ints", []) else 0.0 for i in INTS] for k in keys], dtype=np.float32)
LAM = 3.0
def fit(X, Y): return np.linalg.solve(X.T @ X + LAM * np.eye(X.shape[1]), X.T @ Y)

# Check on held-out ideas so the numbers in the log are honest.
rng = np.random.default_rng(1); idx = rng.permutation(len(keys)); P = np.zeros_like(Y)
for f in np.array_split(idx, 5):
    tr = np.setdiff1d(idx, f); P[f] = X[f] @ fit(X[tr], Y[tr])
r = [round(float(np.corrcoef(P[:, j], Y[:, j])[0, 1]), 2) for j in range(8)]
hit = np.mean([len(set(np.argsort(-P[i, 8:])[:2]) & set(np.nonzero(Y[i, 8:])[0])) > 0 for i in range(len(keys)) if Y[i, 8:].any()])
print(f"Trained on {len(keys)} AI-scored ideas. Held-out r (hands social lasting outdoor skill kids teens adults): {r}; top-2 interests include an AI one: {hit:.0%}")

Wt = fit(X, Y); out = {}
for b in bank:
    k = key(b[0])
    if k in F or k in out: continue
    p = feats(b[0], b[1], b[4]) @ Wt
    fac = {f: round(float(np.clip(p[i], 0, 4)), 1) for i, f in enumerate(FAC)}
    age = [round(float(np.clip(p[5 + i], 0, 1)), 1) for i in range(3)]
    sc = p[8:]; order = [i for i in np.argsort(-sc) if sc[i] > 0.3][:2]
    ints = [INTS[i] for i in order]
    if CAT_INT.get(b[1]) and CAT_INT[b[1]] not in ints: ints = [CAT_INT[b[1]]] + ints[:1]
    out[k] = [fac["hands"], fac["social"], fac["lasting"], fac["outdoor"], fac["skill"], age, ints]
json.dump({"v": d.get("v", ""), "n": len(keys), "f": out}, open(out_path, "w"), separators=(",", ":"))
print(f"Wrote {len(out)} starter ideas to {out_path} ({len(bank) - len(out)} already scored by the AI or repeated).")
