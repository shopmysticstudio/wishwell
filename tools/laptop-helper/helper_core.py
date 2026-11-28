"""Wishwell laptop helper: the part with no window.

Talks to Ollama on this computer (http://127.0.0.1:11434) and to the Wishwell server's private /node routes.
The window (wishwell_helper.py) and the tests both use this file. Standard library only.
"""
import base64
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request

APP_NAME = "WishwellHelper"
DEFAULT_SERVER = "https://wishwell-ai-ideas.shopmysticstudio.workers.dev"
OLLAMA = os.environ.get("OLLAMA_HOST_URL", "http://127.0.0.1:11434")
USER_AGENT = "WishwellLaptopHelper/1.0"

# Models the helper offers, best first for a 12 GB laptop GPU. "gb" is the download and about what it
# needs in GPU memory at the default 8K context (plus about 1 GB).
MODELS = [
    {"name": "qwen3.5:9b", "gb": 6.6, "label": "Qwen 3.5 9B (recommended, fits on a 12 GB GPU)"},
    {"name": "qwen3:14b", "gb": 9.3, "label": "Qwen 3 14B (bigger, a bit slower, tight on 12 GB)"},
    {"name": "qwen3.5:27b", "gb": 17.0, "label": "Qwen 3.5 27B (needs a 20 GB+ GPU; on 12 GB it spills to RAM and runs slowly)"},
]

CATS = ["Tech", "Gaming", "Making", "Art", "Music", "Sports", "Outdoors", "Science",
        "Books", "Food", "Style", "Room", "Experiences", "Beauty", "Other"]

SYSTEM = ("You suggest gift ideas for a wishlist app used by teens and adults. Only gifts suitable for ages 13 and up; "
          "never alcohol, tobacco, vaping, weapons, gambling or adult content. Generic product types only: never brand, "
          "company, franchise, character, band, show or trademarked names. Use honest typical current US store prices. "
          "Use American English and no dashes.")


# ---------- settings ----------
def config_dir():
    base = os.environ.get("APPDATA") or os.path.join(os.path.expanduser("~"), ".config")
    d = os.path.join(base, APP_NAME)
    os.makedirs(d, exist_ok=True)
    return d


def _dpapi(data, protect):
    """Windows: lock the server key to this Windows account (DPAPI). Elsewhere: unchanged."""
    if sys.platform != "win32":
        return data
    import ctypes
    from ctypes import wintypes

    class BLOB(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]
    buf = ctypes.create_string_buffer(data, len(data))
    src, dst = BLOB(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), BLOB()
    fn = ctypes.windll.crypt32.CryptProtectData if protect else ctypes.windll.crypt32.CryptUnprotectData
    if not fn(ctypes.byref(src), None, None, None, None, 0, ctypes.byref(dst)):
        raise OSError("Windows could not lock or unlock the key")
    out = ctypes.string_at(dst.pbData, dst.cbData)
    ctypes.windll.kernel32.LocalFree(dst.pbData)
    return out


def load_config():
    path = os.path.join(config_dir(), "config.json")
    cfg = {"server": DEFAULT_SERVER, "model": "", "fill": True, "token": ""}
    try:
        with open(path, "r", encoding="utf-8") as f:
            cfg.update(json.load(f))
    except (OSError, ValueError):
        pass
    tok = cfg.pop("token_locked", "")
    if tok:
        try:
            cfg["token"] = _dpapi(base64.b64decode(tok), False).decode()
        except Exception:
            cfg["token"] = ""
    return cfg


def save_config(cfg):
    out = dict(cfg)
    tok = out.pop("token", "")
    out["token_locked"] = base64.b64encode(_dpapi(tok.encode(), True)).decode() if tok else ""
    with open(os.path.join(config_dir(), "config.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)


def new_token():
    return secrets.token_urlsafe(36)


# ---------- this computer ----------
def gpu_info():
    """[(name, total MB)] from nvidia-smi, or [] when it can't be read."""
    exe = shutil.which("nvidia-smi")
    if not exe:
        return []
    try:
        flags = 0x08000000 if sys.platform == "win32" else 0  # no console window
        out = subprocess.run([exe, "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=10, creationflags=flags).stdout
    except Exception:
        return []
    gpus = []
    for line in out.strip().splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) == 2 and parts[1].isdigit():
            gpus.append((parts[0], int(parts[1])))
    return gpus


def pick_model(vram_mb):
    """The 27B only when it fits fully on the GPU (16 GB cards and up); otherwise the 9B, which leaves room
    for its working memory on a 12 GB card. The 14B is there to try with Speed test."""
    big = MODELS[2]
    return big["name"] if (big["gb"] + 1.5) * 1024 <= vram_mb else MODELS[0]["name"]


# ---------- HTTP ----------
def _post(url, body, headers=None, timeout=60):
    data = json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method="POST",
                                 headers={"content-type": "application/json", "user-agent": USER_AGENT, **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or "{}")
        except ValueError:
            return e.code, {}


def _get(url, timeout=10):
    req = urllib.request.Request(url, headers={"user-agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode() or "{}")


class ServerError(Exception):
    def __init__(self, msg, status=0, code=""):
        super().__init__(msg)
        self.status, self.code = status, code

    @property
    def busy(self):
        """The server asks for a break: busy, rate limited, or a server error."""
        return self.code == "busy" or self.status == 429 or self.status >= 500


class Server:
    """The Wishwell server's private routes for this laptop."""

    def __init__(self, url, token):
        self.url, self.token = url.rstrip("/"), token

    def call(self, path, body, timeout=60):
        status, data = _post(self.url + path, body, {"Authorization": "Bearer " + self.token}, timeout)
        if status == 404 and path == "/node/hello":
            raise ServerError("The server didn't accept this key. Check that NODE_TOKEN in Cloudflare matches the key in Settings.")
        if status != 200:
            raise ServerError("Server answered %s: %s" % (status, data.get("error", "unknown")), status, data.get("error", ""))
        return data

    def hello(self):
        return self.call("/node/hello", {})

    def work(self, map_n=50, gaps=10):
        return self.call("/node/work", {"map": map_n, "gaps": gaps})

    def factors(self, model, items, dry=False):
        return self.call("/node/factors", {"model": model, "items": items, "dry": dry})

    def ideas(self, term, source, ideas, dry=False):
        return self.call("/node/ideas", {"term": term, "source": source, "ideas": ideas, "dry": dry})


# ---------- Ollama ----------
class OllamaError(Exception):
    pass


def ollama_up():
    try:
        _get(OLLAMA + "/api/version", timeout=3)
        return True
    except Exception:
        return False


def ollama_models():
    try:
        return [m.get("name", "") for m in _get(OLLAMA + "/api/tags").get("models", [])]
    except Exception:
        return []


def has_model(name):
    names = ollama_models()
    return name in names or (":" not in name and name + ":latest" in names)


def pull_model(name, progress=None, stop=None):
    """Download a model through Ollama. progress(fraction or None, text)."""
    req = urllib.request.Request(OLLAMA + "/api/pull", data=json.dumps({"model": name, "stream": True}).encode(),
                                 method="POST", headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=3600) as r:
        for line in r:
            if stop and stop():
                return False
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            if ev.get("error"):
                raise OllamaError(ev["error"])
            total, done = ev.get("total"), ev.get("completed")
            if progress:
                progress(done / total if total and done else None, ev.get("status", ""))
            if ev.get("status") == "success":
                return True
    return True


def chat_json(model, messages, schema, temperature=0.6, num_ctx=8192, timeout=600):
    """One chat call with Ollama's structured output. Returns (parsed JSON, tokens per second)."""
    body = {"model": model, "messages": messages, "stream": False, "format": schema, "think": False,
            "keep_alive": "15m", "options": {"temperature": temperature, "num_ctx": num_ctx}}
    status, data = _post(OLLAMA + "/api/chat", body, timeout=timeout)
    if status == 400 and "think" in json.dumps(data).lower():
        body.pop("think")
        status, data = _post(OLLAMA + "/api/chat", body, timeout=timeout)
    if status != 200:
        raise OllamaError("Ollama answered %s: %s" % (status, data.get("error", "")))
    text = (data.get("message") or {}).get("content", "")
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
    try:
        parsed = json.loads(text)
    except ValueError:
        m = re.search(r"[\[{].*[\]}]", text, flags=re.S)
        if not m:
            raise OllamaError("The model's reply wasn't JSON")
        parsed = json.loads(m.group(0))
    n, ns = data.get("eval_count") or 0, data.get("eval_duration") or 0
    return parsed, (n / (ns / 1e9) if ns else 0.0)


# ---------- prompts ----------
IDEA_SCHEMA = {"type": "object", "properties": {"ideas": {"type": "array", "items": {"type": "object", "properties": {
    "title": {"type": "string"}, "category": {"type": "string", "enum": CATS}, "lo": {"type": "integer"},
    "hi": {"type": "integer"}, "why": {"type": "string"}, "search": {"type": "string"}},
    "required": ["title", "category", "lo", "hi", "why", "search"]}}}, "required": ["ideas"]}

CONSOLE_SCHEMA = {"type": "object", "properties": {"term": {"type": "string"}, **IDEA_SCHEMA["properties"]},
                  "required": ["term", "ideas"]}

FACTOR_SCHEMA = {"type": "object", "properties": {"items": {"type": "array", "items": {"type": "object", "properties": {
    "i": {"type": "integer"}, "kid": {"type": "integer"}, "teen": {"type": "integer"}, "adult": {"type": "integer"},
    "hands": {"type": "integer"}, "social": {"type": "integer"}, "lasting": {"type": "integer"},
    "outdoor": {"type": "integer"}, "skill": {"type": "integer"}, "ints": {"type": "array", "items": {"type": "string"}}},
    "required": ["i", "kid", "teen", "adult", "hands", "social", "lasting", "outdoor", "skill", "ints"]}}}, "required": ["items"]}

IDEA_FIELDS = ('{"title": generic product name under 50 characters in sentence case, "category": one of %s, '
               '"lo": low price in whole US dollars, "hi": high price, "why": one reason under 14 words, '
               '"search": a generic store search phrase}') % ", ".join(CATS)


def avoid_lines(titles, limit=80):
    t = list(titles)[-limit:]
    return ("\nThe app already has these, so don't repeat them or near copies of them:\n" + "; ".join(t)) if t else ""


def gap_messages(term, n, avoid):
    return [{"role": "system", "content": SYSTEM},
            {"role": "user", "content": "Suggest %d specific, buyable gifts for someone who loves %s. If that is a show, game, band or brand, "
             "suggest generic things a fan of its themes would enjoy, without its name. Mix price levels. Answer as JSON "
             "{\"ideas\": [...]}, each element %s.%s" % (n, term, IDEA_FIELDS, avoid_lines(avoid))}]


def fill_messages(category, n, avoid):
    return [{"role": "system", "content": SYSTEM},
            {"role": "user", "content": "Suggest %d specific, buyable gifts in the %s category that a teen or adult would be glad to get. "
             "Cover different kinds of people and price levels from under $20 to about $200. Answer as JSON {\"ideas\": [...]}, "
             "each element %s.%s" % (n, category, IDEA_FIELDS, avoid_lines(avoid))}]


def console_messages(request, n, avoid):
    return [{"role": "system", "content": SYSTEM},
            {"role": "user", "content": "Request from the app's owner: %s\n\nSuggest %d gifts that fit it (stay within any budget it gives). "
             "Also give \"term\": one to three plain lowercase words naming the main interest, like \"art\" or \"weather\". "
             "Answer as JSON {\"term\": ..., \"ideas\": [...]}, each idea %s.%s" % (request, n, IDEA_FIELDS, avoid_lines(avoid, 40))}]


def factor_messages(items, interests):
    lines = "\n".join("%d. %s (%s)" % (i, it["t"], it["c"]) for i, it in enumerate(items))
    return [{"role": "system", "content": "You rate gift ideas. Answer as JSON {\"items\": [...]}."},
            {"role": "user", "content": "Rate each gift idea below. For each one give an object with exactly these keys:\n"
             "{\"i\": its number, \"kid\": 1 if it suits kids under 13 else 0, \"teen\": 1 if it suits teens else 0, \"adult\": 1 if it suits adults else 0,\n"
             "\"hands\": 0 to 4 (0 you just watch, wear or use it, 4 you build or make something with it),\n"
             "\"social\": 0 to 4 (0 used alone, 4 made for friends, family or a group),\n"
             "\"lasting\": 0 to 4 (0 used up fast like food, a candle or a one-time kit, 4 lasts for years),\n"
             "\"outdoor\": 0 to 4 (0 indoors, 4 outdoors),\n"
             "\"skill\": 0 to 4 (0 anyone can enjoy it right away, 4 needs real skill or practice),\n"
             "\"ints\": up to 3 interests it fits, from: %s}.\n\nGift ideas:\n%s" % (", ".join(interests), lines)}]


DASHES = re.compile(r"\s*[\u2012-\u2015]\s*")


def tidy_idea(o):
    """Shape one model idea for the server (the server checks everything again)."""
    def num(v):
        try:
            return max(0, int(round(float(re.sub(r"[^0-9.]", "", str(v)) or 0))))
        except ValueError:
            return 0
    title = DASHES.sub(", ", str(o.get("title", ""))).strip()[:60]
    if title[:1].islower():
        title = title[0].upper() + title[1:]
    lo, hi = num(o.get("lo")), num(o.get("hi"))
    cat = next((c for c in CATS if c.lower() == str(o.get("category", "")).strip().lower()), "Other")
    return {"title": title, "category": cat, "lo": lo, "hi": max(hi, lo),
            "why": DASHES.sub(", ", str(o.get("why", ""))).strip()[:120],
            "search": DASHES.sub(" ", str(o.get("search", ""))).strip()[:80] or title}


def gen_ideas(model, messages, schema=IDEA_SCHEMA):
    out, tps = chat_json(model, messages, schema)
    ideas = [tidy_idea(o) for o in (out.get("ideas") or []) if isinstance(o, dict)]
    return [i for i in ideas if len(i["title"]) >= 2], out.get("term", ""), tps


def gen_factors(model, items, interests):
    out, tps = chat_json(model, factor_messages(items, interests), FACTOR_SCHEMA, temperature=0.1)
    res = []
    for o in out.get("items") or []:
        try:
            i = int(o.get("i"))
        except (TypeError, ValueError):
            continue
        if 0 <= i < len(items):
            res.append({**{k: o.get(k) for k in ("kid", "teen", "adult", "hands", "social", "lasting", "outdoor", "skill", "ints")},
                        "t": items[i]["t"], "c": items[i]["c"]})
    return res, tps


def guess_count(request, default=10):
    m = re.search(r"\b(\d{1,2})\b", request)
    return max(1, min(40, int(m.group(1)))) if m else default


def clean_term(t):
    t = re.sub(r"[^a-z ]+", " ", str(t).lower())
    t = re.sub(r"\s+", " ", t).strip()[:30]
    return t if len(t) >= 3 else ""


# ---------- background work ----------
# Categories with fewer pool ideas than this get topped up while the helper runs.
FILL_TARGET = 80

class Worker:
    """One pass of background work: gift map scores, gap words, then thin categories.

    log(text), progress(done, total), stop() -> bool, stats dict updated in place.
    """

    def __init__(self, server, model, fill=True, log=print, progress=None, stop=None):
        self.s, self.model, self.fill = server, model, fill
        self.log, self.progress, self.stop = log, progress or (lambda d, t: None), stop or (lambda: False)
        self.stats = {"scored": 0, "ideas": 0, "dropped": 0, "tps": 0.0}

    def _tps(self, v):
        if v:
            self.stats["tps"] = round(v, 1)

    def run_once(self, fill_cats=3, per=12):
        w = self.s.work(map_n=60, gaps=10)
        titles = list(w.get("titles", []))
        interests = w.get("interests") or []
        thin = sorted(((n, c) for c, n in (w.get("cats") or {}).items() if c != "Other" and n < FILL_TARGET))[:fill_cats] if self.fill else []
        chunks = [w["map"][i:i + 15] for i in range(0, len(w.get("map", [])), 15)]
        total = len(chunks) + len(w.get("gaps", [])) + len(thin)
        done, saved0 = 0, self.stats["scored"] + self.stats["ideas"]
        if not total:
            self.log("Nothing to do right now.")
            return False
        self.log("Work: %d ideas to score, %d gap words, %d thin categories." % (len(w.get("map", [])), len(w.get("gaps", [])), len(thin)))
        for ch in chunks:
            if self.stop():
                return False
            if w["left"]["factors"] <= 0:
                self.log("Today's scoring limit is used up.")
                break
            try:
                got, tps = gen_factors(self.model, ch, interests)
                self._tps(tps)
                r = self.s.factors(self.model, got)
                self.stats["scored"] += r.get("saved", 0)
                self.log("Scored %d ideas (%s tokens/s)." % (r.get("saved", 0), self.stats["tps"]))
            except ServerError as e:
                if e.busy:
                    raise
                self.log("Scoring chunk skipped: %s" % e)
            except (OllamaError, OSError, ValueError) as e:
                self.log("Scoring chunk skipped: %s" % e)
            done += 1
            self.progress(done, total)
        jobs = [("gap", g["term"], gap_messages(g["term"], per, titles)) for g in w.get("gaps", [])]
        jobs += [("fill", c.lower(), fill_messages(c, per, [t for t in titles][-200:])) for _, c in thin]
        for source, term, msgs in jobs:
            if self.stop():
                return False
            try:
                ideas, _, tps = gen_ideas(self.model, msgs)
                self._tps(tps)
                r = self.s.ideas(term, source, ideas)
                self.stats["ideas"] += r.get("saved", 0)
                self.stats["dropped"] += max(0, len(ideas) - r.get("saved", 0))
                titles += [i["title"] for i in r.get("ok", [])]
                self.log("%s \"%s\": %d new ideas added, %d not used." % ("Gap" if source == "gap" else "Topped up", term, r.get("saved", 0), len(ideas) - r.get("saved", 0)))
                if r.get("over_limit"):
                    self.log("Today's new idea limit is reached.")
                    return False
            except ServerError as e:
                if e.busy:
                    raise
                self.log("Skipped \"%s\": %s" % (term, e))
            except (OllamaError, OSError, ValueError) as e:
                self.log("Skipped \"%s\": %s" % (term, e))
            done += 1
            self.progress(done, total)
        # Nothing saved this pass (all repeats or errors): rest before trying again.
        return self.stats["scored"] + self.stats["ideas"] > saved0

    # Seconds between passes when there was work (BUSY_REST), when there wasn't (IDLE_REST), and after the
    # server asked for a break (busy, 429 or 5xx). Each pass reads the pool once on the server, so passes
    # are spaced out even when there's plenty to do.
    BUSY_REST, IDLE_REST, BACKOFF = 60, 30 * 60, 20 * 60

    def run(self):
        while not self.stop():
            wait = self.IDLE_REST
            try:
                if self.run_once():
                    wait = self.BUSY_REST
            except ServerError as e:
                if e.busy:
                    self.log("The server asked for a break (%s). Waiting %d minutes." % (e.code or e.status, self.BACKOFF // 60))
                    wait = self.BACKOFF
                else:
                    self.log("Server problem: %s" % e)
            except (OSError, ValueError) as e:
                self.log("Couldn't reach the server: %s" % e)
                wait = self.BACKOFF
            for _ in range(int(wait)):
                if self.stop():
                    return
                time.sleep(1)
