# Deploy Multi-Agent Orchestra v30 to Render — exact steps

This folder is the standalone v36 build. It is **not deployed or live
yet** — the steps below are what makes it live. Do them in order.

## What you need first (Harsh does these)

1. **GitHub repo — Harsh creates it himself.**
   Muse cannot create a GitHub repo (GitHub returns 403 for the
   integration), so Harsh must do this one in the browser:
   - Go to https://github.com/new
   - Repository name: `MAOss` (Harsh already created `hrsh-c0de/MAOss` — push there instead of making a new repo)
   - Visibility: Public (or Private — Render can deploy private repos too)
   - Do **not** tick "Add a README" — the folder already has one
   - Click **Create repository**

2. **A Render account** — https://render.com → Sign up (free, GitHub sign-in works).

3. **A free Gemini API key** — https://aistudio.google.com → Get API key
   → Create API key. Copy it; it goes into Render, never into the repo.

## Push this folder to GitHub

From this folder, exact commands to paste:

```
git init
```

```
git add .
```

```
git commit -m "Multi-Agent Orchestra v30 — standalone Render version"
```

```
git branch -M main
```

```
git remote add origin https://github.com/hrsh-c0de/MAOss.git
```

```
git push -u origin main
```

(If GitHub asks for sign-in, use a Personal Access Token as the password,
not your GitHub password.)

## Create the Render service (2 ways — pick one)

### Way A — Blueprint (easiest, uses render.yaml)

1. Render Dashboard → **New +** → **Blueprint**
2. Connect the `multi-agent-orchestra` repo, Render reads `render.yaml` (Docker runtime — the old `env: bun` Blueprint was rejected by Render)
3. Click **Apply** — it creates the Web Service for you
4. Go to the service → **Environment** → add:
   - `GEMINI_API_KEY` = your Gemini key (paste the real key here, in Render only)
   - `GEMINI_MODEL` = `gemini-3.8-flash` (already in render.yaml)
   - `RESEND_API_KEY` = your Resend key (https://resend.com → API Keys)
   - `OTP_EMAIL_FROM` = a verified sender, e.g. `Orchestra <login@example.com>`
5. Wait for the deploy to finish, then open the `https://maoss.onrender.com` link Render shows.

> **IMPORTANT — existing deploys:** if Render already has `GEMINI_MODEL` set
> to the retired `gemini-2.0-flash` in Environment, that value **overrides**
> the code default. Change it to `gemini-3.8-flash` in Render → Environment
> and redeploy, or runs will still fail at Manager planning. As a safety
> net, the server now retries once with `gemini-3.6-flash` if the configured
> model returns 404 / "no longer available" (and logs the fallback).

### Way B — Manual Web Service

1. Render Dashboard → **New +** → **Web Service** → connect the repo
2. Settings:
   - **Name:** `multi-agent-orchestra`
   - **Environment:** `Docker` (the list has no Bun option — use Docker; the repo's Dockerfile builds it)
   - **Plan:** Free
   - Build/start come from the Dockerfile — leave the commands blank
3. **Environment** → Add:
   - `GEMINI_API_KEY` = your Gemini key
   - `GEMINI_MODEL` = `gemini-3.8-flash`
   - `RESEND_API_KEY` = your Resend key
   - `OTP_EMAIL_FROM` = a verified sender, e.g. `Orchestra <login@example.com>`
   - (Optional) `TAVILY_API_KEY` = your Tavily key, only if you have one
4. Click **Create Web Service** and wait for the first deploy.

## Check it worked

1. Open the Render link. You should see the Emerald Dark control deck.
2. Pick the **Student performance report** example and tap **Run orchestra**.
   The first run can take 1–3 minutes (5–7 Gemini calls). Watch each
   agent turn green.
3. If a step fails, tap **Resume run** — passed steps are not re-done.
4. If every run fails at the Manager step with a key error, the
   `GEMINI_API_KEY` in Render → Environment is missing or wrong — fix it
   there and redeploy (Manual Deploy → Deploy latest commit).
5. Sign-in is email OTP (v36): the login pop-up asks for name + email
   only. A 6-digit code is emailed privately to that email via Resend —
   it is never shown on screen. New users see the login pop-up;
   returning users go straight in. If no Resend key is set, no code can
   be sent, and the box says so — set the Resend keys first.

## After deploy

- **Free tier sleeps:** after ~15 minutes with no visitors, Render's free
  service sleeps; the first visit after that takes ~30–60 seconds to wake up.
- **Runs are not permanent on free:** the SQLite file is on ephemeral disk
  — past runs disappear on restart/redeploy. To keep history, add a
  Render Disk (paid) or move to Postgres later.
- **Updating:** push a new commit to GitHub — Render redeploys automatically.
- **Never commit `.env`** or any API key. Keys live only in Render →
  Environment.
- **Vercel:** do not deploy this folder to Vercel — see `VERCEL.md`.
  This Bun server + SQLite build needs a persistent server, which
  Render provides and Vercel does not.
