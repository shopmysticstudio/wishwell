#!/usr/bin/env python3
"""Make funny, animated vertical (1080x1920, 30 fps) Wishwell reels from promo/fun_reels.json.

Each reel: a meme-style hook whose words pop in, the hook snapping into a white caption bar,
five gift cards that spring in with a joke line each, and a share-bait end card with confetti.
The audio track is silent on purpose, so a trending sound can be added in Instagram.
Nothing here posts anything.

    python3 promo/make_fun.py --fonts ~/.cache/promo/fonts --emoji NotoColorEmoji.ttf --out out/

Free tools only: Pillow, numpy, ffmpeg.
"""
import argparse, json, math, os, random, subprocess, sys, unicodedata

from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_videos import Art, nice_title, price, ROOT, W, H, FPS, GOLD, CREAM  # noqa: E402

INK = (24, 24, 32)
ITEM_EMOJI = [("frog", "🐸"), ("book light", "📖"), ("book", "📚"), ("sock", "🧦"), ("moon globe", "🌕"),
              ("moon", "🌙"), ("pen", "🖊️"), ("cocoa", "☕"), ("tea", "🍵"), ("glove", "🧤"),
              ("diffuser", "🌿"), ("photo", "📸"), ("flower", "💐"), ("controller", "🕹️"),
              ("keycap", "⌨️"), ("keyboard", "⌨️"), ("handheld", "👾"), ("virtual reality", "🥽"),
              ("headset", "🎧"), ("multi tool", "🔧"), ("espresso", "☕"), ("phone mount", "📱"),
              ("map", "🗺️"), ("blanket", "🏈"), ("star projector", "✨"), ("space", "🚀"),
              ("lamp", "🌗"), ("telescope", "🔭")]
CONFETTI = [(255, 201, 74), (255, 107, 129), (110, 214, 255), (140, 230, 160), (255, 255, 255), (190, 140, 255)]


def item_emoji(key, cat):
    for kw, e in ITEM_EMOJI:
        if kw in key: return e
    return "🎁"

def hexrgb(h): h = h.lstrip("#"); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def ease_out(x): x = clamp(x); return 1 - (1 - x) ** 3
def ease_in(x): x = clamp(x); return x ** 3
def spring(t, k=7.0, w=13.0):
    """0 -> 1 with a springy overshoot; t in seconds since start."""
    if t <= 0: return 0.0
    return 1 - math.exp(-k * t) * math.cos(w * t)
def pop(t, dur=0.32):
    """Scale for a pop-in: 0 -> ~1.15 -> 1."""
    if t <= 0: return 0.0
    if t >= dur * 2.2: return 1.0
    return spring(t, 9.0, 16.0)

def is_emoji(tok):
    return any(ord(c) > 0x2100 and unicodedata.category(c) in ("So", "Sk", "Cn", "Mn") for c in tok) and not any(c.isalnum() for c in tok)


class Fun:
    def __init__(self, art):
        self.a = art; self.cache = {}

    def emoji(self, ch, size):
        k = ("e", ch, size)
        if k not in self.cache: self.cache[k] = self.a.emoji(ch, size)
        return self.cache[k]

    def token(self, tok, size, fill, stroke, wght=900):
        k = ("t", tok, size, fill, stroke, wght)
        if k in self.cache: return self.cache[k]
        if is_emoji(tok):
            im = self.emoji(tok, int(size * 0.95)) or Image.new("RGBA", (1, 1))
        else:
            f = self.a.nunito(size, wght); sw = max(0, int(size * 0.09)) if stroke else 0
            bb = f.getbbox(tok, stroke_width=sw)
            im = Image.new("RGBA", (bb[2] - bb[0] + 4, int(size * 1.25) + 2 * sw), (0, 0, 0, 0))
            ImageDraw.Draw(im).text((2 - bb[0], sw), tok, font=f, fill=fill,
                                    stroke_width=sw, stroke_fill=stroke if stroke else None)
        self.cache[k] = im; return im

    def layout(self, text, maxw, maxlines, start, minsize, fill, stroke, wght=900):
        """Word-wrapped layout; returns (size, [(img, x, y)], block_w, block_h) centered in maxw."""
        for size in range(start, minsize - 1, -4):
            toks = [self.token(w, size, fill, stroke, wght) for w in text.split()]
            sp = int(size * 0.28); lines, cur, cw = [], [], 0
            for t in toks:
                add = t.width + (sp if cur else 0)
                if cur and cw + add > maxw: lines.append((cur, cw)); cur, cw = [t], t.width
                else: cur.append(t); cw += add
            if cur: lines.append((cur, cw))
            if len(lines) <= maxlines or size - 4 < minsize: break
        lh = int(size * 1.17); out = []
        for li, (ts, w) in enumerate(lines):
            x = (maxw - w) // 2
            for t in ts:
                out.append((t, x, li * lh + (lh - t.height) // 2)); x += t.width + sp
        return size, out, maxw, lh * len(lines)


def rounded(size, r, fill, shadow=0):
    w, h = size; pad = shadow * 2
    im = Image.new("RGBA", (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
    if shadow:
        s = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ImageDraw.Draw(s).rounded_rectangle((pad, pad + shadow // 2, pad + w, pad + h + shadow // 2), r, fill=(0, 0, 0, 120))
        im = Image.alpha_composite(im, s.filter(ImageFilter.GaussianBlur(shadow)))
    ImageDraw.Draw(im).rounded_rectangle((pad, pad, pad + w, pad + h), r, fill=fill)
    return im, pad


def paste_center(frame, im, cx, cy, scale=1.0, rot=0.0, alpha=1.0):
    if im is None or scale <= 0.01 or alpha <= 0.01: return
    if abs(scale - 1) > 0.005:
        im = im.resize((max(1, int(im.width * scale)), max(1, int(im.height * scale))), Image.BICUBIC)
    if abs(rot) > 0.05: im = im.rotate(rot, Image.BICUBIC, expand=True)
    if alpha < 0.999:
        a = im.getchannel("A").point(lambda v: int(v * alpha)); im = im.copy(); im.putalpha(a)
    frame.alpha_composite(im, (int(cx - im.width / 2), int(cy - im.height / 2))) if (
        0 <= int(cx - im.width / 2) and 0 <= int(cy - im.height / 2) and
        int(cx - im.width / 2) + im.width <= W and int(cy - im.height / 2) + im.height <= H) else \
        frame.paste(im, (int(cx - im.width / 2), int(cy - im.height / 2)), im)


class Reel:
    HOOK_GAP, HOLD, SNAP, ITEM, END = 0.14, 0.9, 0.35, 2.15, 3.0
    BAR_TOP = 150  # keep text below Instagram's top overlay

    def __init__(self, fun, r, pool):
        self.f, self.r = fun, r; a = fun.a
        c1, c2 = hexrgb(r["colors"][0]), hexrgb(r["colors"][1])
        self.items = []
        for k, quip in r["items"]:
            x = pool[k]
            self.items.append({"key": k, "title": nice_title(x["t"]), "price": price(x), "quip": quip,
                               "emoji": item_emoji(k, x.get("c"))})
        nwords = len(r["hook"].split())
        self.t_hook_done = 0.25 + nwords * self.HOOK_GAP + 0.3
        self.t_snap = self.t_hook_done + self.HOLD
        self.t_items = self.t_snap + self.SNAP
        self.t_end = self.t_items + 5 * self.ITEM
        self.total = self.t_end + self.END
        self._bg(c1, c2)
        # big hook (white, dark outline)
        self.hsize, self.hwords, _, self.hh = fun.layout(r["hook"], 920, 5, 128, 64, (255, 255, 255), INK)
        # meme bar
        _, bw, _, bh = fun.layout(r["hook"], 940, 3, 62, 40, INK, None, 800)
        self.bar_h = self.BAR_TOP + bh + 44
        bar = Image.new("RGBA", (W, self.bar_h), (255, 255, 255, 255))
        for im, x, y in bw: bar.alpha_composite(im, (70 + x, self.BAR_TOP + 22 + y))
        self.bar = bar
        self.cards = [self._card(i, it) for i, it in enumerate(self.items)]
        self._end_layers()
        rng = random.Random(r["id"])
        self.conf = [(rng.uniform(-1, 1) * 1500, rng.uniform(-2600, -900), rng.choice(CONFETTI),
                      rng.uniform(0, 360), rng.uniform(-720, 720), rng.randint(14, 26), rng.uniform(0, .25))
                     for _ in range(160)]

    # ---------- static layers ----------
    def _bg(self, c1, c2):
        g = Image.new("RGB", (1, 256))
        for y in range(256):
            u = y / 255; g.putpixel((0, y), tuple(int(c1[i] * (1 - u) + c2[i] * u) for i in range(3)))
        self.base = g.resize((W, H), Image.BICUBIC).convert("RGBA")
        light = tuple(min(255, int(v * 1.9 + 40)) for v in c2)
        blob = Image.new("L", (1300, 1300), 0); ImageDraw.Draw(blob).ellipse((250, 250, 1050, 1050), fill=120)
        self.blob = Image.new("RGBA", blob.size, light + (0,)); self.blob.putalpha(blob.filter(ImageFilter.GaussianBlur(170)))
        stars = Image.new("RGBA", (W, H * 2), (0, 0, 0, 0)); d = ImageDraw.Draw(stars); rr = random.Random(7)
        for _ in range(170):
            x, y, s = rr.randrange(W), rr.randrange(H * 2), rr.choice([1, 2, 2, 3, 4])
            d.ellipse((x - s, y - s, x + s, y + s), fill=(255, 245, 215, rr.randrange(70, 200)))
        self.stars = stars

    def _card(self, i, it):
        f, a = self.f, self.f.a
        cw, M = 820, 70  # card width, margin around the card so the badge and shadow fit
        tmp = ImageDraw.Draw(Image.new("RGBA", (4, 4)))
        size, tw, _, th = f.layout(it["title"], cw - 100, 2, 86, 52, INK, None, 900)
        qf = a.caveat(68); qlines = Art.wrap(tmp, it["quip"], qf, cw - 90)
        ty = 400; cy = ty + th + 30; qy = cy + 84 + 26; ch = qy + 78 * len(qlines) + 40
        card, pad = rounded((cw, ch), 64, CREAM + (255,), shadow=26)
        body = Image.new("RGBA", (card.width + 2 * M, card.height + 2 * M), (0, 0, 0, 0))
        body.alpha_composite(card, (M, M)); pad += M
        d = ImageDraw.Draw(body)
        for im, x, y in tw: body.alpha_composite(im, (pad + 50 + x, pad + ty + y))
        pf = a.nunito(52, 900); pt = it["price"]; pw = int(d.textlength(pt, font=pf)) + 76
        chip, _ = rounded((pw, 84), 42, GOLD + (255,))
        body.alpha_composite(chip, (pad + (cw - pw) // 2, pad + cy))
        d.text((pad + cw // 2, pad + cy + 42), pt, font=pf, fill=INK, anchor="mm")
        badge = Image.new("RGBA", (170, 170), (0, 0, 0, 0)); bd = ImageDraw.Draw(badge)
        bd.ellipse((8, 8, 162, 162), fill=INK); bd.ellipse((16, 16, 154, 154), fill=(255, 107, 129))
        bd.text((85, 88), f"#{i + 1}", font=a.nunito(66, 900), fill=(255, 255, 255), anchor="mm")
        qim = Image.new("RGBA", (cw, 78 * len(qlines) + 20), (0, 0, 0, 0)); qd = ImageDraw.Draw(qim)
        for li, ln in enumerate(qlines):
            qd.text((cw // 2, 42 + li * 78), ln, font=qf, fill=(150, 55, 110), anchor="mm")
        return {"body": body, "pad": pad, "badge": badge, "quip": qim, "quip_y": pad + qy,
                "emoji": f.emoji(it["emoji"], 300), "w": body.width, "h": body.height, "cw": cw}

    def _end_layers(self):
        f, a = self.f, self.f.a
        _, ew, _, eh = f.layout(self.r["end"], 920, 4, 100, 58, (255, 255, 255), INK)
        self.end_words, self.end_h = ew, eh
        tag = "Free gift ideas made for your person"
        tf = a.nunito(46, 800)
        self.tag = f.token(tag, 46, (255, 255, 255), None, 800)
        pill, _ = rounded((440, 96), 48, GOLD + (255,))
        ImageDraw.Draw(pill).text((220, 48), "link in bio", font=a.nunito(50, 900), fill=INK, anchor="mm")
        self.pill = pill
        m = a.mark; s = 150 / m.height
        self.mark = m.resize((int(m.width * s), 150), Image.LANCZOS)
        self.word = f.token("Wishwell", 76, (255, 255, 255), None, 900)

    # ---------- frames ----------
    def frame(self, t):
        fr = self.base.copy()
        bx = int(-110 + 120 * math.sin(t * 0.55)); by = int(380 + 160 * math.sin(t * 0.37 + 1))
        fr.alpha_composite(self.blob, (max(0, bx), by)) if bx >= 0 else fr.paste(self.blob, (bx, by), self.blob)
        off = int(t * 38) % H
        fr.alpha_composite(self.stars.crop((0, off, W, off + H)))
        if t < self.t_items: self._hook(fr, t)
        if self.t_items - 0.05 <= t < self.t_end + 0.3: self._items(fr, t)
        if self.t_snap <= t < self.t_end + 0.35: self._bar(fr, t)
        if t >= self.t_end: self._end(fr, t - self.t_end)
        self._progress(fr, t)
        return fr.convert("RGB")

    def _hook(self, fr, t):
        out = ease_in((t - self.t_snap) / self.SNAP) if t > self.t_snap else 0.0
        top = 820 - self.hh // 2 - int(out * 500)
        shake = 0
        if self.t_hook_done - 0.3 < t < self.t_hook_done: shake = int(10 * math.sin(t * 90))
        for i, (im, x, y) in enumerate(self.hwords):
            s = pop(t - 0.25 - i * self.HOOK_GAP)
            if s <= 0: continue
            paste_center(fr, im, 80 + x + im.width / 2 + shake, top + y + im.height / 2,
                         s * (1 - 0.5 * out), alpha=1 - out)
        # reaction emoji bounces in after the last word
        et = t - self.t_hook_done + 0.25
        if et > 0:
            e = self.f.emoji(self.r["emoji"], 300)
            bob = 22 * math.sin(et * 7) if et > 0.5 else 0
            paste_center(fr, e, W / 2, top + self.hh + 230 + bob, pop(et, 0.4) * (1 - out),
                         rot=8 * math.sin(et * 5), alpha=1 - out)

    def _bar(self, fr, t):
        u = ease_out((t - self.t_snap) / 0.3)
        if t > self.t_end: u = 1 - ease_in((t - self.t_end) / 0.35)
        y = int(-self.bar_h * (1 - u))
        fr.alpha_composite(self.bar, (0, 0), (0, -y, W, self.bar_h)) if y < 0 else fr.alpha_composite(self.bar, (0, 0))

    def _items(self, fr, t):
        cx, cyc = 520, self.bar_h + (H - 430 - self.bar_h) // 2 + 10
        for i, c in enumerate(self.cards):
            t0 = self.t_items + i * self.ITEM; lt = t - t0
            if lt < -0.01 or lt > self.ITEM + 0.3: continue
            s = spring(lt, 6.5, 11.0)
            y = cyc + (1 - s) * 1300; rot = -14 * (1 - s) + (3 if i % 2 else -3) * s
            x = cx
            leave = (lt - (self.ITEM - 0.24)) / 0.3
            if leave > 0:
                e = ease_in(leave); x -= e * 1250; rot += 22 * e
            if i == 4 and lt > self.ITEM - 0.24:  # last card flies up for the end card
                x = cx; y = cyc - ease_in(leave) * 1700; rot = (3 if i % 2 else -3) + 10 * ease_in(leave)
            card = c["body"].copy(); pad = c["pad"]
            es = pop(lt - 0.25, 0.35)
            if es > 0:
                bob = 10 * math.sin((lt - 0.6) * 6) if lt > 0.6 else 0
                em = c["emoji"]
                if abs(es - 1) > 0.005:
                    em = em.resize((max(1, int(em.width * es)), max(1, int(em.height * es))), Image.BICUBIC)
                card.alpha_composite(em, (pad + c["cw"] // 2 - em.width // 2, int(pad + 215 - em.height // 2 + bob)))
            qt = ease_out((lt - 0.75) / 0.35)
            if qt > 0:
                q = c["quip"]
                if qt < 1:
                    q = q.copy(); q.putalpha(q.getchannel("A").point(lambda v: int(v * qt)))
                card.alpha_composite(q, (pad + int((1 - qt) * 50), c["quip_y"]))
            bs = pop(lt - 0.15, 0.3)
            if bs > 0:
                b = c["badge"].resize((max(1, int(170 * bs)), max(1, int(170 * bs))), Image.BICUBIC).rotate(-12, Image.BICUBIC)
                card.alpha_composite(b, (pad + 24 - b.width // 2, pad + 24 - b.height // 2))
            paste_center(fr, card, x, y, 1.0, rot)

    def _end(self, fr, et):
        # confetti
        d = ImageDraw.Draw(fr)
        for vx, vy, col, a0, av, sz, delay in self.conf:
            tt = et - delay
            if tt <= 0: continue
            px = W / 2 + vx * tt; py = 900 + vy * tt + 1900 * tt * tt
            if not (-50 < px < W + 50 and -50 < py < H + 50): continue
            ang = math.radians(a0 + av * tt); w2, h2 = sz, sz * 0.45
            pts = [(px + math.cos(ang) * dx - math.sin(ang) * dy, py + math.sin(ang) * dx + math.cos(ang) * dy)
                   for dx, dy in ((-w2, -h2), (w2, -h2), (w2, h2), (-w2, h2))]
            d.polygon(pts, fill=col)
        top = 430
        shake = int(12 * math.sin(et * 80) * max(0, 1 - et / 0.6))
        for i, (im, x, y) in enumerate(self.end_words):
            s = pop(et - 0.05 - i * 0.06)
            if s > 0: paste_center(fr, im, 80 + x + im.width / 2 + shake, top + y + im.height / 2, s)
        # the five item emojis in a row ("which would you pick?")
        ry = top + self.end_h + 120
        for i, it in enumerate(self.items):
            s = pop(et - 0.45 - i * 0.08, 0.3)
            if s > 0:
                paste_center(fr, self.f.emoji(it["emoji"], 130), 140 + i * 200, ry + 6 * math.sin(et * 6 + i), s)
        my = ry + 230
        s = pop(et - 0.9, 0.35)
        if s > 0:
            paste_center(fr, self.mark, W / 2 - self.word.width / 2 - 20, my, s)
            paste_center(fr, self.word, W / 2 + self.mark.width / 2 + 10, my, s)
        s = pop(et - 1.1, 0.3)
        if s > 0: paste_center(fr, self.tag, W / 2, my + 150, s)
        s = pop(et - 1.3, 0.35)
        if s > 0: paste_center(fr, self.pill, W / 2, my + 270, s * (1 + 0.04 * math.sin(et * 8)))

    def _progress(self, fr, t):
        if t < self.t_snap or t > self.t_end: return
        u = clamp((t - self.t_items) / (self.t_end - self.t_items))
        y = self.bar_h if t > self.t_snap + 0.3 else int(self.bar_h * ease_out((t - self.t_snap) / 0.3))
        ImageDraw.Draw(fr).rectangle((0, y, int(W * u), y + 12), fill=GOLD)

    def caption(self):
        lines = [self.r["hook"], ""]
        for i, it in enumerate(self.items):
            lines.append(f"{i + 1}. {it['title']} ({it['price']})")
        lines += ["", "Which one would you pick, 1 to 5?", self.r["end"], "",
                  "Price ranges are estimates. Free gift ideas made for your person on Wishwell (link in bio).", "",
                  " ".join("#" + x for x in self.r["tags"] + ["wishwell", "giftideas"] if x)]
        out, seen = [], set()
        for ln in lines:
            if ln.startswith("#"):
                ln = " ".join(w for w in ln.split() if not (w in seen or seen.add(w)))
            out.append(ln)
        return "\n".join(out)


def render(reel, outdir):
    os.makedirs(outdir, exist_ok=True)
    n = int(math.ceil(reel.total * FPS))
    mp4 = os.path.join(outdir, "video.mp4")
    p = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                          "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                          "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
                          "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p",
                          "-profile:v", "high", "-c:a", "aac", "-b:a", "128k", "-shortest",
                          "-movflags", "+faststart", mp4], stdin=subprocess.PIPE)
    cover_t = reel.t_snap - 0.05
    for k in range(n):
        t = k / FPS; im = reel.frame(t)
        if abs(t - cover_t) < 0.5 / FPS: im.save(os.path.join(outdir, "cover.jpg"), quality=92)
        p.stdin.write(im.tobytes())
    p.stdin.close(); p.wait()
    if p.returncode: sys.exit("ffmpeg failed")
    meta = {"id": reel.r["id"], "title": reel.r["hook"], "seconds": round(n / FPS, 1), "caption": reel.caption(),
            "ideas": [{"key": it["key"], "title": it["title"], "price": it["price"], "quip": it["quip"]} for it in reel.items],
            "audio": "silent (add a trending sound in Instagram)"}
    json.dump(meta, open(os.path.join(outdir, "meta.json"), "w"), indent=1)
    return meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--fonts", required=True); ap.add_argument("--emoji", required=True)
    ap.add_argument("--out", required=True); ap.add_argument("--only", default="")
    ap.add_argument("--frames", default="", help="comma list of seconds: save stills only, no video")
    a = ap.parse_args()
    pool = {x["k"]: x for x in json.load(open(os.path.join(ROOT, "beta", "pool.json")))["pool"]}
    fun = Fun(Art(a.fonts, a.emoji))
    for r in json.load(open(os.path.join(ROOT, "promo", "fun_reels.json"))):
        if a.only and r["id"] not in a.only.split(","): continue
        reel = Reel(fun, r, pool); od = os.path.join(a.out, r["id"])
        if a.frames:
            os.makedirs(od, exist_ok=True)
            for s in a.frames.split(","):
                t = float(s) if float(s) >= 0 else reel.total + float(s)
                reel.frame(t).save(os.path.join(od, f"f{t:05.2f}.jpg"), quality=85)
            print(r["id"], "total", round(reel.total, 2)); continue
        m = render(reel, od); print(r["id"], m["seconds"], "s")


if __name__ == "__main__":
    main()
