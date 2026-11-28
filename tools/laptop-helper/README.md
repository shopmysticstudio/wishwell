# Wishwell Helper (laptop)

A Windows app that runs a free local AI model (through Ollama) to help Wishwell:

- **Background:** scores pool ideas for the gift map, writes ideas for interest words that phones found nothing for,
  and tops up thin categories. It pulls work from the Wishwell server and sends results back. The cloud's nightly
  jobs skip anything the laptop already did, and the other way round.
- **Idea console:** type a request like `20 ideas for teen girls into art under $50`, review the ideas, untick or fix
  any, press **Check with server** to see which would be accepted, then **Send checked ideas**.

The server checks everything the laptop sends the same way it checks AI ideas (no brand names, 13+ only, real
prices, no repeats of pool ideas). A daily cap (3,000 new ideas, 5,000 scores) limits the damage if the key ever leaks.

## What you need

- Windows with an NVIDIA graphics card (made for an RTX 5070 Ti laptop, 12 GB).
- About 10 GB free disk space: Ollama (about 2 GB), the model (about 7 GB), this app (about 60 MB).
- Ollama, free from https://ollama.com/download

## Setup

1. Install Ollama from https://ollama.com/download and open it once (it then runs in the tray).
2. Download `WishwellHelper.exe` (from the GitHub Actions run named "Laptop helper (Windows)", artifact
   `WishwellHelper-windows`) and run it. Windows SmartScreen may warn because the app isn't signed: More info, Run anyway.
3. **Settings, Make a new key.** The key is copied to your clipboard and saved on this laptop (locked to your
   Windows account).
4. In the Cloudflare dashboard: Workers and Pages, `wishwell-ai-ideas`, Settings, Variables and Secrets, Add.
   Type **Secret**, name `NODE_TOKEN`, paste the key, Deploy.
5. Back in the app: **Test connection** should say "Connected to the Wishwell server."
6. **Download model** (Qwen 3.5 9B is picked for a 12 GB card). Then **Speed test**.
7. **Background, Start.** Keep the laptop plugged in. **Stop** whenever you want the GPU back.

## Models

| Model | Download | Notes |
|---|---|---|
| qwen3.5:9b | about 7 GB | Default. Fits fully on a 12 GB GPU with room to work. |
| qwen3:14b | about 9 GB | Bigger, older generation, tight on 12 GB. Try it with Speed test. |
| qwen3.5:27b | about 17 GB | Too big for 12 GB: part runs on the CPU, so it's several times slower. |

## Build the .exe yourself

```
cd tools\laptop-helper
build.bat
```

## Server side

`server/ai-ideas/worker.js`, routes `/node/hello`, `/node/work`, `/node/factors`, `/node/ideas`. Only answer with the
`NODE_TOKEN` Secret set (32+ characters) and `Authorization: Bearer <key>`. `{"dry": true}` checks and saves nothing.
Laptop ideas land in `gap_ideas` with `src` = `node:gap`, `node:fill` or `node:console` (migration 0014), so they can
be reviewed or removed as a group:

```sql
SELECT src, COUNT(*) FROM gap_ideas GROUP BY src;
DELETE FROM gap_ideas WHERE src LIKE 'node:%';
```
