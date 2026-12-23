#!/usr/bin/env python3
"""Post ONE queued video. Run only by the "Post one promo video" workflow, after Leo approves that run.

    python3 promo/post_video.py --id 20261129-gamer

Instagram Reels (public): needs IG_USER_ID (the Instagram account id) and IG_ACCESS_TOKEN. Meta fetches the video from the
public Pages address, so the video must already be live on the site.
TikTok (optional): sends the video to the TikTok inbox as a draft; Leo finishes posting in the app.
Needs TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET and TIKTOK_REFRESH_TOKEN.
A platform without its secrets is skipped. Nothing is printed that contains a token.
Writes promo/queue/<id>/posted.json so a video is never posted twice.
"""
import argparse, datetime, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# New Meta apps use "API setup with Unified login": graph.facebook.com with a business system-user token.
# Tokens from the app dashboard's "Generate token" start with IG and use graph.instagram.com;
# system-user tokens use graph.facebook.com. IG_API_HOST overrides the guess.
def ig_base():
    tok = os.environ.get("IG_ACCESS_TOKEN", "")
    host = os.environ.get("IG_API_HOST") or ("graph.instagram.com" if tok.startswith("IG") else "graph.facebook.com")
    return "https://" + host + "/" + os.environ.get("IG_API_VERSION", "v25.0")
TT = "https://open.tiktokapis.com"


def req(method, url, data=None, headers=None, body=None, timeout=120):
    h = dict(headers or {})
    if data is not None:
        body = urllib.parse.urlencode(data).encode(); h.setdefault("Content-Type", "application/x-www-form-urlencoded")
    r = urllib.request.Request(url, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            raw = resp.read()
            return resp.status, (json.loads(raw) if raw[:1] in (b"{", b"[") else raw)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: return e.code, json.loads(raw)
        except ValueError: return e.code, raw[:500]


def scrub(obj):
    """Error bodies can echo a token back; never print one."""
    s = json.dumps(obj) if not isinstance(obj, (bytes, str)) else (obj.decode("utf-8", "replace") if isinstance(obj, bytes) else obj)
    for k in ("IG_ACCESS_TOKEN", "TIKTOK_CLIENT_SECRET", "TIKTOK_REFRESH_TOKEN"):
        v = os.environ.get(k)
        if v: s = s.replace(v, "***")
    return re.sub(r"(access_token=)[^&\s\"]+", r"\1***", s)[:800]


def wait_live(url, minutes=10):
    for _ in range(minutes * 6):
        st, _ = req("HEAD", url)
        if st == 200: return True
        time.sleep(10)
    return False


EXPECT_IG_USERNAME = "wishwell_app"


def check_instagram_account():
    """Ask Instagram which account the token belongs to. Refuse unless it is EXPECT_IG_USERNAME and matches IG_USER_ID."""
    uid, tok = os.environ["IG_USER_ID"], os.environ["IG_ACCESS_TOKEN"]
    IG = ig_base()
    if "graph.instagram.com" in IG:
        st, r = req("GET", IG + "/me?" + urllib.parse.urlencode({"fields": "user_id,username", "access_token": tok}))
        got_id = str((r or {}).get("user_id", "")) if isinstance(r, dict) else ""
    else:
        st, r = req("GET", IG + f"/{uid}?" + urllib.parse.urlencode({"fields": "id,username", "access_token": tok}))
        got_id = str((r or {}).get("id", "")) if isinstance(r, dict) else ""
    name = (r or {}).get("username", "") if isinstance(r, dict) else ""
    if st != 200: raise RuntimeError(f"couldn't read the Instagram account ({st}): {scrub(r)}")
    if name.lower() != EXPECT_IG_USERNAME: raise RuntimeError(f"the token is for @{name or '?'}, not @{EXPECT_IG_USERNAME}; nothing posted")
    if got_id != str(uid): raise RuntimeError(f"@{name} id doesn't match IG_USER_ID; nothing posted")
    return name


def instagram(meta, video_url, cover_url):
    uid, tok = os.environ["IG_USER_ID"], os.environ["IG_ACCESS_TOKEN"]
    IG = ig_base()
    auth = {"Authorization": "Bearer " + tok}
    st, r = req("POST", f"{IG}/{uid}/media", headers=auth, data={
        "media_type": "REELS", "video_url": video_url, "cover_url": cover_url,
        "caption": meta["caption"], "share_to_feed": "true"})
    if st != 200 or "id" not in r: raise RuntimeError(f"Instagram container failed ({st}): {scrub(r)}")
    cid = r["id"]
    for _ in range(40):  # up to about 10 minutes
        time.sleep(15)
        st, r = req("GET", f"{IG}/{cid}?fields=status_code,status", headers=auth)
        code = (r or {}).get("status_code") if isinstance(r, dict) else None
        print("Instagram processing:", code)
        if code == "FINISHED": break
        if code in ("ERROR", "EXPIRED"): raise RuntimeError(f"Instagram could not process the video: {scrub(r)}")
    else:
        raise RuntimeError("Instagram took too long to process the video; nothing was published.")
    st, r = req("POST", f"{IG}/{uid}/media_publish", headers=auth, data={"creation_id": cid})
    if st != 200 or "id" not in r: raise RuntimeError(f"Instagram publish failed ({st}): {scrub(r)}")
    mid = r["id"]
    st, r = req("GET", f"{IG}/{mid}?fields=permalink", headers=auth)
    return {"media_id": mid, "permalink": (r or {}).get("permalink") if isinstance(r, dict) else None}


def tiktok_token():
    st, r = req("POST", f"{TT}/v2/oauth/token/", data={
        "client_key": os.environ["TIKTOK_CLIENT_KEY"], "client_secret": os.environ["TIKTOK_CLIENT_SECRET"],
        "grant_type": "refresh_token", "refresh_token": os.environ["TIKTOK_REFRESH_TOKEN"]})
    if st != 200 or "access_token" not in r: raise RuntimeError(f"TikTok sign-in refresh failed ({st}): {scrub(r)}")
    new_rt = r.get("refresh_token")
    if new_rt and new_rt != os.environ["TIKTOK_REFRESH_TOKEN"]:
        # Hand the new refresh token to the workflow (masked), which saves it if SECRETS_PAT is set.
        print(f"::add-mask::{new_rt}")
        out = os.environ.get("GITHUB_OUTPUT")
        if out: open(out, "a").write(f"tiktok_refresh={new_rt}\n")
    return r["access_token"]


def tiktok(path):
    tok = tiktok_token()
    size = os.path.getsize(path)
    auth = {"Authorization": "Bearer " + tok, "Content-Type": "application/json; charset=UTF-8"}
    body = json.dumps({"source_info": {"source": "FILE_UPLOAD", "video_size": size, "chunk_size": size, "total_chunk_count": 1}}).encode()
    st, r = req("POST", f"{TT}/v2/post/publish/inbox/video/init/", headers=auth, body=body)
    data = (r or {}).get("data", {}) if isinstance(r, dict) else {}
    if st != 200 or "upload_url" not in data: raise RuntimeError(f"TikTok upload start failed ({st}): {scrub(r)}")
    with open(path, "rb") as f: blob = f.read()
    st, r = req("PUT", data["upload_url"], body=blob, headers={
        "Content-Type": "video/mp4", "Content-Length": str(size), "Content-Range": f"bytes 0-{size - 1}/{size}"}, timeout=600)
    if st not in (200, 201): raise RuntimeError(f"TikTok upload failed ({st}): {scrub(r)}")
    pid = data["publish_id"]; status = None
    for _ in range(20):
        time.sleep(10)
        st, r = req("POST", f"{TT}/v2/post/publish/status/fetch/", headers=auth, body=json.dumps({"publish_id": pid}).encode())
        status = ((r or {}).get("data") or {}).get("status") if isinstance(r, dict) else None
        print("TikTok:", status)
        if status in ("SEND_TO_USER_INBOX", "PUBLISH_COMPLETE"): break
        if status == "FAILED": raise RuntimeError(f"TikTok processing failed: {scrub(r)}")
    return {"publish_id": pid, "status": status, "note": "Draft is in your TikTok inbox; open TikTok to post it."}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--id", required=True)
    ap.add_argument("--site", default="https://shopmysticstudio.github.io/wishwell/")
    ap.add_argument("--check-only", action="store_true", help="Only check which Instagram account the token is for; post nothing")
    a = ap.parse_args()
    if not re.fullmatch(r"[a-z0-9-]{6,80}", a.id): sys.exit("Bad video id")
    d = os.path.join(ROOT, "promo", "queue", a.id)
    if not os.path.exists(os.path.join(d, "meta.json")): sys.exit(f"No queued video {a.id}")
    if not os.path.exists(os.path.join(d, "okayed.json")):
        sys.exit("Not okayed on the Reel Review page, so nothing was posted.")
    posted_path = os.path.join(d, "posted.json")
    posted = json.load(open(posted_path)) if os.path.exists(posted_path) else {}
    meta = json.load(open(os.path.join(d, "meta.json")))
    base = a.site.rstrip("/") + f"/promo/queue/{a.id}/"
    results, errors = {}, []

    want_ig = bool(os.environ.get("IG_USER_ID") and os.environ.get("IG_ACCESS_TOKEN"))
    want_tt = all(os.environ.get(k) for k in ("TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "TIKTOK_REFRESH_TOKEN"))
    if not (want_ig or want_tt): sys.exit("No platform is connected yet (no secrets set), so nothing was posted.")
    if want_ig:
        try: acct = check_instagram_account()
        except Exception as e: sys.exit(f"Account check failed: {e}")
        print(f"Account check: the Instagram token is for @{acct}.")
        if os.environ.get("GITHUB_STEP_SUMMARY"): open(os.environ["GITHUB_STEP_SUMMARY"], "a").write(f"Account check: posting as **@{acct}**\n\n")
    if a.check_only:
        print("Check only: nothing was posted."); return
    if not want_ig: sys.exit("Instagram isn't connected, so nothing was posted.")

    if want_ig and "instagram" not in posted:
        if not wait_live(base + "video.mp4"):
            errors.append("instagram: the video isn't live on the site yet")
        else:
            try: results["instagram"] = instagram(meta, base + "video.mp4", base + "cover.jpg")
            except Exception as e: errors.append(f"instagram: {e}")
    if want_tt and "tiktok" not in posted:
        try: results["tiktok"] = tiktok(os.path.join(d, "video.mp4"))
        except Exception as e: errors.append(f"tiktok: {e}")

    now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    for k, v in results.items(): posted[k] = dict(v, at=now)
    if results: json.dump(posted, open(posted_path, "w"), indent=1)

    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    lines = [f"## {meta['title']}", ""]
    for k, v in results.items():
        lines.append(f"- **{k}**: posted" + (f", [open it]({v['permalink']})" if v.get("permalink") else "") + (f". {v['note']}" if v.get("note") else ""))
    for e in errors: lines.append(f"- **failed**: {e}")
    if not results and not errors: lines.append("Already posted everywhere that's connected; nothing done.")
    print("\n".join(lines))
    if summary: open(summary, "a").write("\n".join(lines) + "\n")
    if errors: sys.exit(1)


if __name__ == "__main__":
    main()
