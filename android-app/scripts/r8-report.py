#!/usr/bin/env python3
"""R8 report for the release build: how much of the code R8 renamed (Play's "obfuscation" check),
and a check that the names the web page and Android look up at runtime were kept.
Usage: r8-report.py mapping.txt app-release.aab"""
import re, sys, zipfile
from collections import Counter

mapping, aab = sys.argv[1], sys.argv[2]
cls = Counter(); ren = Counter(); mem = Counter(); mren = Counter()
kept_names = {}
kept_members = set()
cur = None
group = lambda c: ("app" if c.startswith("com.shopmysticstudio.") else "capacitor" if c.startswith(("com.getcapacitor.", "com.capacitorjs.")) else
                   "androidx" if c.startswith(("androidx.", "android.support.")) else "mediapipe" if c.startswith("com.google.mediapipe.") else
                   "protobuf" if c.startswith("com.google.protobuf.") else "kotlin" if c.startswith(("kotlin.", "kotlinx.")) else "other")
for line in open(mapping, encoding="utf-8"):
    if line.startswith("#") or not line.strip():
        continue
    if not line.startswith(" "):
        m = re.match(r"(\S+) -> (\S+):", line)
        if not m:
            continue
        cur, new = m.group(1), m.group(2)
        g = group(cur); cls[g] += 1
        if cur != new: ren[g] += 1
        kept_names[cur] = new
        continue
    m = re.match(r"\s+(?:\d+:\d+:)?(\S+) (\S+?)(\(.*\))?(?::\d+)*(?::\d+:\d+)? -> (\S+)", line)
    if m and cur:
        g = group(cur); mem[g] += 1
        if m.group(2) != m.group(4): mren[g] += 1
        else: kept_members.add((cur, m.group(2)))

tc, tr, tm, tmr = sum(cls.values()), sum(ren.values()), sum(mem.values()), sum(mren.values())
print(f"Classes renamed: {tr} of {tc} ({100*tr/max(tc,1):.0f}%)   members renamed: {tmr} of {tm} ({100*tmr/max(tm,1):.0f}%)")
for g in sorted(cls, key=lambda g: -cls[g]):
    print(f"  {g:10s} classes {ren[g]:5d}/{cls[g]:5d} renamed   members {mren[g]:6d}/{mem[g]:6d} renamed")

# Class names: Capacitor finds plugins by their annotation, so only our plugin classes must keep names.
need = ["com.shopmysticstudio.wishwell.WishwellNativePlugin", "com.shopmysticstudio.wishwell.SoundCheckPlugin",
        "com.google.mediapipe.tasks.text.textembedder.TextEmbedder"]
# Member names the page or the WebView call by name at runtime.
need_members = {"com.getcapacitor.MessageHandler": ["postMessage"],
                "com.shopmysticstudio.wishwell.WishwellNativePlugin": ["warm", "score", "sims", "putList", "getList", "install", "deviceState"],
                "com.shopmysticstudio.wishwell.SoundCheckPlugin": []}
bad = [c for c in need if kept_names.get(c) != c]
for c in need:
    print(f"  {'kept' if kept_names.get(c) == c else 'RENAMED' if c in kept_names else 'not in mapping'}: {c}")
for c, ms in need_members.items():
    for m in ms:
        ok = (c, m) in kept_members
        print(f"  {'kept' if ok else 'MISSING'}: {c}.{m}")
        if not ok: bad.append(c + "." + m)
names = zipfile.ZipFile(aab).namelist()
inside = [n for n in names if "proguard.map" in n or "obfuscation" in n.lower()]
print("Mapping file inside the bundle:", ", ".join(inside) or "NONE")
if bad: sys.exit("These must keep their names: " + ", ".join(bad))
if not inside: sys.exit("No mapping file inside the bundle")
