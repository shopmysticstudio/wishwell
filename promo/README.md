# Promo videos you approve one by one

1. **Make a promo video** (`.github/workflows/promo-make.yml`) runs daily at 10:07 AM Eastern, or by hand.
   It makes one 9:16 video from the idea list (`promo/make_videos.py`: Pillow, ffmpeg and a free Piper voice),
   saves it in `promo/queue/<id>/` (video.mp4, cover.jpg, meta.json with the caption) and starts one
   **Post one promo video** run for it. It skips a day when 3 videos already wait for approval.
2. **Post one promo video** (`.github/workflows/promo-post.yml`) shows the video and caption in the run summary,
   then waits at the `social-post` environment. Approve it in the GitHub app and it posts that one video
   (`promo/post_video.py`). Reject it and nothing is posted. It writes `posted.json` so a video never posts twice.

Platforms (checked Nov 28, 2026):
- **Instagram Reels**: posts publicly. Works for your own Creator or Business account with no app review.
- **TikTok**: puts the video in your TikTok inbox as a draft; you tap Post in TikTok. Needs TikTok to approve
  the developer app first. Optional; skipped until its secrets are set.
- **YouTube Shorts**: uploads from an unaudited app are locked private, so not wired in yet.
- **Pinterest**: trial apps can only make pins visible to you, so not wired in yet.

Queued videos are public files on the site (unlinked) because Instagram fetches the video from a public address.
Themes, voice lines and hashtags are at the top of `make_videos.py`. Voice: Piper LibriTTS (CC BY 4.0 dataset).
Setup steps: `promo/SETUP.md`.
