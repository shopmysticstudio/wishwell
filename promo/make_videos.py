#!/usr/bin/env python3
"""Make vertical (1080x1920) Wishwell promo videos from the built-in idea list.

Each video: a hook card, five gift ideas from beta/pool.json, and an end card, with a free
Piper text-to-speech voice. Output goes in promo/queue/<id>/ (video.mp4, cover.jpg, meta.json).
Nothing here posts anything; promo/post_video.py does that, one video per approval.

    python3 promo/make_videos.py --count 1 --fonts ~/.cache/promo/fonts \
        --voice ~/.cache/promo/voice/en-us-libritts-high.onnx

Free tools only: Pillow, numpy, ffmpeg, piper-tts. The voice is Piper's LibriTTS model
(dataset license CC BY 4.0).
"""
import argparse, datetime, json, os, random, re, subprocess, sys, tempfile, wave

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W, H, FPS, SR = 1080, 1920, 30, 22050
CREAM = (255, 248, 236); DEEP = (22, 26, 54); NAVY = (35, 40, 77)
GOLD = (255, 201, 74); SOFT = (215, 210, 235); MUTED = (170, 165, 200)

# Themes. Each picks ideas from the pool; "say" is what the voice reads on the hook card.
THEMES = [
    {"id": "secret-santa", "picks": ["book light", "secret message decoder pen", "frog phone stand", "cozy socks set", "moon phase nightlight"], "kicker": "Secret Santa panic?", "hook": "Secret Santa soon and you have nothing?",
     "say": "Secret Santa soon and you have nothing? Five ideas under twenty five dollars.",
     "max": 25, "tags": ["secretsanta", "giftsunder25", "christmasgifts"]},
    {"id": "skip-the-mug", "picks": ["warm touchscreen gloves", "candy tasting box from around the world", "ergonomic laptop stand", "scratch off world map", "stovetop espresso maker"], "kicker": "Cyber Monday cart", "hook": "Skip the mug. Get one of these instead",
     "say": "Skip the mug this year. Get one of these instead.",
     "max": 60, "min_hi": 25, "tags": ["cybermonday", "giftideas", "christmasgifts"]},
    {"id": "dont-want-anything", "picks": ["hot cocoa and tea sampler", "monthly flower delivery", "escape room experience", "fresh pasta making class", "concert tickets for a favorite artist"], "kicker": "Send this to them", "hook": "For the person who says \"I don't want anything\"",
     "say": "For the person who always says they don't want anything. Try these.",
     "cats": ["Experiences", "Making", "Room", "Food", "Other"], "tags": ["giftsforhim", "giftsforher", "hardtoshopfor"]},
    {"id": "gamer-not-mousepad", "picks": ["custom gaming controller skin", "mechanical keyboard keycap set", "mini retro handheld game", "gaming headset", "virtual reality headset"], "kicker": "For the gamer", "hook": "Your gamer friend doesn't need another mousepad",
     "say": "Your gamer friend does not need another mousepad. Here is what to get instead.",
     "ints": ["Gaming"], "words": ["gaming", "controller", "vr", "console", "handheld"], "tags": ["gamergifts", "giftsforgamers", "giftideas"]},
    {"id": "space-friend", "picks": ["moon globe", "space exploration book", "moon phase lamp", "star projector", "telescope for beginners"], "kicker": "For space fans", "hook": "For the friend who won't stop talking about space",
     "say": "For the friend who will not stop talking about space. Five ideas.",
     "cats": ["Science"], "ints": ["Space and science"], "tags": ["spacegifts", "sciencegifts", "giftideas"]},
    {"id": "coworker-under-25", "kicker": "Gift guide", "hook": "Coworker gifts under $25",
     "say": "Stuck on a gift for a coworker? Here are five ideas under twenty five dollars.",
     "max": 25, "tags": ["coworkergifts", "secretsanta", "giftsunder25"]},
    {"id": "stocking-stuffers", "kicker": "Under $15", "hook": "Stocking stuffers they will actually use",
     "say": "Need stocking stuffers that won't end up in a drawer? Try these.",
     "max": 15, "tags": ["stockingstuffers", "giftideas", "christmasgifts"]},
    {"id": "under-50", "kicker": "Gift guide", "hook": "Gifts under $50 that feel bigger",
     "say": "Five gifts under fifty dollars that feel like way more.",
     "max": 50, "min_hi": 25, "tags": ["giftsunder50", "giftideas", "christmasgifts"]},
    {"id": "music-lover", "kicker": "For the music lover", "hook": "Gifts for someone who lives for music",
     "say": "Shopping for someone who always has headphones on? Here are five ideas.",
     "cats": ["Music"], "ints": ["Music"], "tags": ["musicgifts", "giftsformusicians", "giftideas"]},
    {"id": "artist", "kicker": "For the artist", "hook": "Gifts for the friend who draws on everything",
     "say": "Got a friend who doodles on everything? These are for them.",
     "cats": ["Art"], "tags": ["giftsforartists", "artgifts", "giftideas"]},
    {"id": "outdoors", "kicker": "For the outdoorsy one", "hook": "Gifts for someone who'd rather be outside",
     "say": "For the person who'd rather be outside. Five ideas.",
     "cats": ["Outdoors", "Sports"], "tags": ["outdoorgifts", "campinggifts", "giftideas"]},
    {"id": "space-science", "kicker": "For space and science fans", "hook": "Gifts for the space nerd",
     "say": "Shopping for a space and science nerd? Here are five ideas.",
     "cats": ["Science"], "ints": ["Space and science"], "tags": ["spacegifts", "sciencegifts", "giftideas"]},
    {"id": "gamer", "kicker": "For the gamer", "hook": "Gifts for the gamer in your life",
     "say": "Buying for a gamer and have no clue? Start here.",
     "ints": ["Gaming"], "words": ["gaming", "controller", "vr", "console", "handheld"], "tags": ["gamergifts", "giftsforgamers", "giftideas"]},
    {"id": "maker", "kicker": "For makers", "hook": "Gifts for people who build stuff",
     "say": "For the friend who is always building something. Five ideas.",
     "cats": ["Making"], "ints": ["Making"], "tags": ["makergifts", "diygifts", "giftideas"]},
    {"id": "cozy-room", "kicker": "For the cozy one", "hook": "Gifts that make a room feel cozy",
     "say": "Five gifts that make any room feel cozier.",
     "cats": ["Room"], "ints": ["Room setup"], "tags": ["cozygifts", "roomdecor", "giftideas"]},
    {"id": "bookworm", "kicker": "For the bookworm", "hook": "Gifts for someone who's always reading",
     "say": "Shopping for someone who always has a book? Try these.",
     "cats": ["Books"], "ints": ["Books"], "tags": ["booklovergifts", "bookish", "giftideas"]},
    {"id": "foodie", "kicker": "For the foodie", "hook": "Gifts for the person who loves to cook",
     "say": "For the person who is always in the kitchen. Five ideas.",
     "cats": ["Food"], "ints": ["Cooking"], "tags": ["foodiegifts", "giftsforcooks", "giftideas"]},
    {"id": "tech", "kicker": "For the tech fan", "hook": "Tech gifts that aren't another charger",
     "say": "Tech gifts that aren't just another charger.",
     "cats": ["Tech"], "tags": ["techgifts", "gadgets", "giftideas"]},
    {"id": "has-everything", "kicker": "Hard to shop for?", "hook": "Gifts for the person who has everything",
     "say": "What do you get the person who has everything? Here are five ideas.",
     "cats": ["Experiences", "Making", "Room", "Food", "Other"], "tags": ["giftsforhim", "giftsforher", "giftideas"]},
]
NUMBERS = ["One", "Two", "Three", "Four", "Five"]
EMOJI = {"Art": "🎨", "Food": "🍪", "Tech": "🔌", "Room": "🛋️", "Books": "📚", "Making": "🛠️",
         "Outdoors": "🏕️", "Other": "🎁", "Music": "🎵", "Science": "🔭", "Style": "👟", "Gaming": "🎮",
         "Sports": "⚽", "Experiences": "🎟️", "Beauty": "💄"}
SMALL = {"a", "an", "and", "for", "of", "the", "to", "with", "in", "on", "set", "kit"}
FIX = {"diy": "DIY", "3d": "3D", "led": "LED", "wi-fi": "Wi-Fi", "lofi": "LoFi", "vr": "VR", "pc": "PC"}


# ---------- picking ideas ----------

def nice_title(t):
    out = []
    for i, w in enumerate(t.split()):
        lw = w.lower()
        if lw in FIX: out.append(FIX[lw])
        elif i and lw in {"a", "an", "and", "for", "of", "the", "to", "with", "in", "on"}: out.append(lw)
        else: out.append(lw[:1].upper() + lw[1:])
    return " ".join(out)

def words(t):
    return {w for w in re.findall(r"[a-z0-9]+", t.lower()) if w not in SMALL}

def score(x):
    return (x.get("kept", 0) + 2 * x.get("top", 0) + 1) / (x.get("shown", 0) + 2) - 0.08 * x.get("cut", 0)

def pick_ideas(pool, tags, theme, used_keys, rng, n=5):
    """tags = the pool's per-idea factors ("f"); an idea's first two interest tags say what it is for."""
    if theme.get("picks"):  # hand-picked lists, used as is, in order
        by = {x["k"]: x for x in pool}
        return [by[k] for k in theme["picks"] if k in by]
    def fits(x):
        if not x.get("t") or not x.get("lo") or not x.get("hi"): return False
        if x.get("k") in used_keys: return False
        ages = set((tags.get(x["k"]) or {}).get("a", []))
        if ages and not ages & {"teen", "adult"}: return False
        if re.search(r"\b(kids?|toddler|baby|little)\b", x["t"].lower()): return False
        if "max" in theme and x["hi"] > theme["max"] * 1.2: return False
        if "min_hi" in theme and x["hi"] < theme["min_hi"]: return False
        cats, ints, kw = theme.get("cats"), theme.get("ints"), theme.get("words")
        if cats or ints or kw:
            own = set((tags.get(x["k"]) or {}).get("ints", [])[:2])
            return bool((cats and x.get("c") in cats) or (ints and set(ints) & own) or (kw and set(kw) & words(x["t"])))
        return True
    cands = [x for x in pool if fits(x)]
    # Best-liked first, with a little shuffle so two runs of a theme differ.
    cands.sort(key=lambda x: score(x) + rng.random() * 0.15, reverse=True)
    chosen = []
    for x in cands:
        if any(len(words(x["t"]) & words(c["t"])) / max(1, len(words(x["t"]) | words(c["t"]))) >= 0.34 for c in chosen):
            continue  # skip near-duplicates like "Moon Phase Lamp" and "Moon Phase Desk Lamp"
        chosen.append(x)
        if len(chosen) == n: break
    return chosen

def price(x):
    r5 = lambda v: max(5, int(round(v / 5.0)) * 5)
    lo, hi = r5(x["lo"]), r5(x["hi"])
    return f"${lo}" if lo >= hi else f"${lo} to ${hi}"


# ---------- voice ----------

class Voice:
    def __init__(self, model, speaker, speed):
        from piper import PiperVoice, SynthesisConfig
        self.v = PiperVoice.load(model)
        self.cfg = SynthesisConfig(speaker_id=speaker, length_scale=1.0 / speed)

    def say(self, text):
        a = [np.frombuffer(c.audio_int16_bytes, dtype=np.int16) for c in self.v.synthesize(text, syn_config=self.cfg)]
        return (np.concatenate(a).astype(np.float32) / 32768.0) if a else np.zeros(1, np.float32)

def chime(freq=880.0, dur=0.22, vol=0.08):
    t = np.arange(int(SR * dur)) / SR
    env = np.exp(-t * 18)
    return (vol * env * (np.sin(2 * np.pi * freq * t) + 0.4 * np.sin(2 * np.pi * freq * 2 * t))).astype(np.float32)


# ---------- drawing ----------

class Art:
    def __init__(self, fonts, emoji_font):
        self.fd = fonts; self.ef = ImageFont.truetype(emoji_font, 109) if emoji_font else None
        self.mark = Image.open(os.path.join(ROOT, "promo", "assets", "mark.png")).convert("RGBA")
        self.bg = self._bg()

    def nunito(self, size, wght=900):
        f = ImageFont.truetype(os.path.join(self.fd, "Nunito.ttf"), size); f.set_variation_by_axes([wght]); return f

    def caveat(self, size):
        f = ImageFont.truetype(os.path.join(self.fd, "Caveat.ttf"), size); f.set_variation_by_axes([700]); return f

    def emoji(self, ch, size):
        if not self.ef: return None
        im = Image.new("RGBA", (160, 160), (0, 0, 0, 0))
        ImageDraw.Draw(im).text((80, 80), ch, font=self.ef, embedded_color=True, anchor="mm")
        bb = im.getbbox()
        if not bb: return None
        im = im.crop(bb); s = size / max(im.size)
        return im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)

    def _bg(self):
        b = Image.new("RGBA", (W, H), DEEP)
        g = Image.new("L", (W, H), 0); ImageDraw.Draw(g).ellipse((-250, 250, 1330, 1450), fill=110)
        g = g.filter(ImageFilter.GaussianBlur(220))
        b = Image.composite(Image.new("RGBA", (W, H), (78, 66, 112, 255)), b, g)
        d = ImageDraw.Draw(b); r = random.Random(11)
        for _ in range(80):
            x, y, s = r.randrange(W), r.randrange(H), r.choice([1, 2, 2, 3])
            d.ellipse((x - s, y - s, x + s, y + s), fill=(255, 240, 200, r.randrange(80, 210)))
        return b

    @staticmethod
    def wrap(d, text, font, maxw):
        out, cur = [], ""
        for w in text.split():
            t = (cur + " " + w).strip()
            if d.textlength(t, font=font) <= maxw: cur = t
            else:
                if cur: out.append(cur)
                cur = w
        if cur: out.append(cur)
        return out

    def fit(self, d, text, maxw, maxlines, start, minsize):
        s = start
        while s >= minsize:
            f = self.nunito(s); ls = self.wrap(d, text, f, maxw)
            if len(ls) <= maxlines and all(d.textlength(l, font=f) <= maxw for l in ls): return f, ls
            s -= 4
        f = self.nunito(minsize); return f, self.wrap(d, text, f, maxw)

    def lines(self, d, ls, font, y, fill, lh):
        for i, l in enumerate(ls): d.text((W / 2, y + i * lh), l, font=font, fill=fill, anchor="ma")

    def card(self, im, box, r):
        x0, y0, x1, y1 = box
        sh = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ImageDraw.Draw(sh).rounded_rectangle((x0, y0 + 14, x1, y1 + 14), r, fill=(10, 12, 30, 140))
        im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(30)))
        ImageDraw.Draw(im).rounded_rectangle(box, r, fill=NAVY)

    def hook(self, v, a):
        im = self.bg.copy(); d = ImageDraw.Draw(im)
        d.text((W / 2, 440), v["kicker"], font=self.caveat(88), fill=GOLD, anchor="mm")
        f, ls = self.fit(d, v["hook"], 940, 4, 132, 84)
        lh = int(f.size * 1.08); y0 = 540 + int((1 - a) * 60)
        self.lines(d, ls, f, y0, CREAM, lh)
        d.text((W / 2, y0 + len(ls) * lh + 50), "5 ideas, price ranges included", font=self.nunito(48, 700), fill=SOFT, anchor="ma")
        return im

    def item(self, v, i, a):
        idea = v["ideas"][i]
        im = self.bg.copy(); d = ImageDraw.Draw(im)
        d.text((W / 2, 300), v["kicker"], font=self.caveat(64), fill=SOFT, anchor="mm")
        s = 0.86 + 0.14 * a
        cw, ch = int(860 * s), int(1020 * s)
        box = (W // 2 - cw // 2, 980 - ch // 2, W // 2 + cw // 2, 980 + ch // 2)
        self.card(im, box, 56); d = ImageDraw.Draw(im)
        d.text((W / 2, box[1] + int(110 * s)), f"#{i + 1} of {len(v['ideas'])}", font=self.caveat(int(100 * s)), fill=GOLD, anchor="mm")
        e = self.emoji(EMOJI.get(idea["c"], "🎁"), int(300 * s))
        if e: im.alpha_composite(e, (W // 2 - e.width // 2, box[1] + int(220 * s)))
        d = ImageDraw.Draw(im)
        nf = self.nunito(int(84 * s)); ls = self.wrap(d, idea["title"], nf, cw - 100)[:2]
        self.lines(d, ls, nf, box[1] + int(580 * s), CREAM, int(92 * s))
        d.text((W / 2, box[3] - int(110 * s)), idea["price"], font=self.nunito(int(70 * s)), fill=GOLD, anchor="mm")
        d.text((W / 2, 1600), "price ranges are estimates", font=self.nunito(32, 600), fill=MUTED, anchor="mm")
        return im

    def end(self, v, a):
        im = self.bg.copy()
        sz = int(560 + 60 * a)
        m = self.mark.resize((sz, sz), Image.LANCZOS); im.alpha_composite(m, (W // 2 - sz // 2, 330 - (sz - 560) // 2))
        d = ImageDraw.Draw(im)
        d.text((W / 2, 1010), "Wishwell", font=self.nunito(150), fill=CREAM, anchor="mm")
        d.text((W / 2, 1125), "Send this to someone who needs it", font=self.caveat(76), fill=GOLD, anchor="mm")
        self.lines(d, ["Get gift ideas made for your person.", "Free. Link in bio"], self.nunito(54, 800), 1220, (225, 220, 245), 70)
        return im


# ---------- one video ----------

def ease(x): x = max(0.0, min(1.0, x)); return 1 - (1 - x) ** 3

def render(v, art, voice, outdir):
    # Voice lines, one per card; each card lasts as long as its line (with a floor).
    says = [v["say"]] + [f"{NUMBERS[i]}. {x['title']}." for i, x in enumerate(v["ideas"])] + \
           ["Send this to someone who needs it. And get ideas made for your person, free on Wishwell. Link in bio."]
    floors = [2.2] + [1.6] * len(v["ideas"]) + [3.0]
    clips = [voice.say(s) for s in says]
    durs = [max(f, len(c) / SR + 0.35) for f, c in zip(floors, clips)]
    total = sum(durs)
    audio = np.zeros(int(SR * (total + 0.2)), np.float32)
    t0 = 0.0
    for k, (c, dur) in enumerate(zip(clips, durs)):
        if 0 < k < len(clips) - 1:
            ch = chime(660 + 110 * (k % 3)); s = int(t0 * SR); audio[s:s + len(ch)] += ch
        s = int((t0 + 0.12) * SR); audio[s:s + len(c)] += c[: len(audio) - s]
        t0 += dur
    audio = np.clip(audio / max(1.0, np.abs(audio).max() / 0.95), -1, 1)

    os.makedirs(outdir, exist_ok=True)
    tmp = tempfile.mkdtemp()
    wav = os.path.join(tmp, "a.wav")
    with wave.open(wav, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((audio * 32767).astype(np.int16).tobytes())
    out = os.path.join(outdir, "video.mp4")
    p = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                          "-r", str(FPS), "-i", "-", "-i", wav, "-c:v", "libx264", "-preset", "medium", "-crf", "21",
                          "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-shortest",
                          "-movflags", "+faststart", out], stdin=subprocess.PIPE)
    starts = np.cumsum([0] + durs[:-1])
    n_frames = int(round(total * FPS)); last = (None, None)
    for f in range(n_frames):
        t = f / FPS
        k = int(np.searchsorted(starts, t, side="right") - 1); lt = t - starts[k]
        a = round(ease(lt / 0.35), 3)
        if last[0] == (k, a):
            p.stdin.write(last[1]); continue  # still frame: reuse the bytes
        if k == 0: im = art.hook(v, a)
        elif k == len(durs) - 1: im = art.end(v, a)
        else: im = art.item(v, k - 1, a)
        b = im.convert("RGB").tobytes(); p.stdin.write(b); last = ((k, a), b)
    p.stdin.close()
    if p.wait() != 0: sys.exit("ffmpeg failed")
    # Cover: the hook card, fully drawn.
    art.hook(v, 1.0).convert("RGB").save(os.path.join(outdir, "cover.jpg"), quality=88)
    return round(total, 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pool", default=os.path.join(ROOT, "beta", "pool.json"))
    ap.add_argument("--queue", default=os.path.join(ROOT, "promo", "queue"))
    ap.add_argument("--count", type=int, default=1)
    ap.add_argument("--theme", default="", help="theme id to force (otherwise the least recently used)")
    ap.add_argument("--fonts", required=True, help="folder with Nunito.ttf and Caveat.ttf")
    ap.add_argument("--emoji-font", default="/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf")
    ap.add_argument("--voice", required=True, help="Piper .onnx voice model")
    ap.add_argument("--speaker", type=int, default=342)
    ap.add_argument("--speed", type=float, default=1.35, help="1.0 is Piper's normal pace")
    ap.add_argument("--site", default="https://shopmysticstudio.github.io/wishwell/")
    ap.add_argument("--new-ids", default="", help="write the new video ids here, one per line")
    a = ap.parse_args()

    data = json.load(open(a.pool)); pool, tags = data["pool"], data.get("f", {})
    os.makedirs(a.queue, exist_ok=True)
    state_path = os.path.join(a.queue, "state.json")
    state = json.load(open(state_path)) if os.path.exists(state_path) else {"themes": {}, "ideas": []}
    rng = random.Random()
    art = Art(a.fonts, a.emoji_font if os.path.exists(a.emoji_font) else None)
    voice = Voice(a.voice, a.speaker, a.speed)
    today = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d")
    new = []
    for _ in range(a.count):
        order = [t for t in THEMES if not a.theme or t["id"] == a.theme]
        if not order: sys.exit(f"No theme called {a.theme}")
        order.sort(key=lambda t: (state["themes"].get(t["id"], ""), rng.random()))
        for theme in order:
            ideas = pick_ideas(pool, tags, theme, set(state["ideas"][-60:]), rng)
            if len(ideas) == 5: break
        else:
            sys.exit("Not enough fresh ideas for any theme")
        vid = f"{today}-{theme['id']}"
        n = 2
        while os.path.exists(os.path.join(a.queue, vid)): vid = f"{today}-{theme['id']}-{n}"; n += 1
        v = dict(theme)
        v["ideas"] = [{"key": x["k"], "title": nice_title(x["t"]), "c": x["c"], "price": price(x)} for x in ideas]
        outdir = os.path.join(a.queue, vid)
        secs = render(v, art, voice, outdir)
        listing = "\n".join(f"{i + 1}. {x['title']} ({x['price']})" for i, x in enumerate(v["ideas"]))
        hashtags = " ".join("#" + t for t in theme["tags"] + ["wishwell", "giftguide"])
        meta = {
            "id": vid, "theme": theme["id"], "made": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
            "seconds": secs, "title": theme["hook"], "ideas": v["ideas"],
            "caption": f"{theme['hook']}\n\nWhich one would you pick, 1 to 5?\n\n{listing}\n\nSend this to someone who needs it. Price ranges are estimates. Get ideas made for your person, free on Wishwell (link in bio).\n\n{hashtags}",
            "site": a.site, "voice": f"Piper LibriTTS speaker {a.speaker} (CC BY 4.0 dataset)",
        }
        json.dump(meta, open(os.path.join(outdir, "meta.json"), "w"), indent=1, ensure_ascii=False)
        state["themes"][theme["id"]] = meta["made"]
        state["ideas"] = (state["ideas"] + [x["k"] for x in ideas])[-200:]
        new.append(vid)
        print(f"made {vid} ({secs} s)")
    json.dump(state, open(state_path, "w"), indent=1)
    if a.new_ids:
        open(a.new_ids, "w").write("\n".join(new) + "\n")


if __name__ == "__main__":
    main()
