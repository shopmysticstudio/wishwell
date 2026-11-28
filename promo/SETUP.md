# Setup, one step at a time

Nothing posts until steps 1 to 5 are done. Each step is yours because it needs your accounts.

## 1. Make your Instagram a Creator account
Instagram app > your profile > menu > Settings and activity > Account type and tools >
Switch to professional account > Creator. (Skip if it already is one.)

## 2. Make a Meta developer app
Go to https://developers.facebook.com/apps and sign in with the Facebook or Instagram login you use.
Create app > use case **Manage messaging & content on Instagram** > no business portfolio > name it
`Wishwell Poster` > Create.

## 3. Get the Instagram token and ID
In the app: Instagram > **API setup with Instagram login** > 2. Generate access tokens > Add account >
sign in to your Instagram > copy the **token** and the **Instagram user ID** shown next to your account.
Keep the token private. It lasts 60 days.

## 4. Make the approval gate in GitHub
https://github.com/shopmysticstudio/wishwell/settings/environments > New environment > name:

```
social-post
```

Tick **Required reviewers**, add `shopmysticstudio`, Save protection rules.
Then under Environment secrets > Add secret, twice:

```
IG_USER_ID
```

```
IG_ACCESS_TOKEN
```

## 5. Turn it on
Merge the `promo-videos` branch into `main` (or tell Claude to).
Then Actions > Make a promo video > Run workflow. A "Post video ..." run appears and waits;
the GitHub app notifies you. Open it, watch the video, tap Approve (or Reject).

## Later: TikTok (draft to your inbox)
https://developers.tiktok.com > Manage apps > create app, add **Login Kit** and **Content Posting API**
with scope `video.upload`, submit for review. After approval, Claude can help you get a refresh token.
Secrets: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_REFRESH_TOKEN`, and optionally
`SECRETS_PAT` (a fine-grained token with Secrets write on this repo) so a rotated TikTok token gets saved.
