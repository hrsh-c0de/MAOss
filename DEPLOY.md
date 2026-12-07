# Deploy Multi-Agent Orchestra to Render — exact steps

## What you need first (Harsh does these)

1. **GitHub repo — Harsh creates it himself.**
   Muse cannot create a GitHub repo (GitHub returns 403 for the
   integration), so Harsh must do this one in the browser:
   - Go to https://github.com/new
   - Repository name: `multi-agent-orchestra`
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
git commit -m "Multi-Agent Orchestra — standalone Render version"
```

```
git branch -M main
```

```
git remote add origin https://github.com/hrsh-c0de/multi-agent-orchestra.git
```

```
git push -u origin main
```

(If GitHub asks for sign-in, use a Personal Access Token as the password,
not your GitHub password.)

## Create the Render service (2 ways — pick one)

### Way A — Blueprint (easiest, uses render.yaml)

1. Render Dashboard → **New +** → **Blueprint**
2. Connect the `multi-agent-orchestra` repo, Render reads `render.yaml`
3. Click **Apply** — it creates the Web Service for you
4. Go to the service → **Environment** → add:
   - `GEMINI_API_KEY` = your Gemini key (paste the real key here, in Render only)
   - `GEMINI_MODEL` = `gemini-2.0-flash` (already in render.yaml)
5. Wait for the deploy to finish, then open the `https://multi-agent-orchestra.onrender.com` link Render shows.

### Way B — Manual Web Service

1. Render Dashboard → **New +** → **Web Service** → connect the repo
2. Settings:
   - **Name:** `multi-agent-orchestra`
   - **Environment:** `Bun`
   - **Plan:** Free
   - **Build Command:** `bun install && bun run build`
   - **Start Command:** `bun run start`
3. **Environment** → Add:
   - `GEMINI_API_KEY` = your Gemini key
   - `GEMINI_MODEL` = `gemini-2.0-flash`
   - (Optional) `TAVILY_API_KEY` = your Tavily key, only if you have one
4. Click **Create Web Service** and wait for the first deploy.

## Check it worked

1. Open the Render link. You should see the dark navy control deck.
2. Pick the **Student performance report** example and tap **Run orchestra**.
   The first run can take 1–3 minutes (5–7 Gemini calls). Watch each
   agent turn green.
3. If a step fails, tap **Resume run** — passed steps are not re-done.
4. If every run fails at the Manager step with a key error, the
   `GEMINI_API_KEY` in Render → Environment is missing or wrong — fix it
   there and redeploy (Manual Deploy → Deploy latest commit).

## After deploy

- **Free tier sleeps:** after ~15 minutes with no visitors, Render's free
  service sleeps; the first visit after that takes ~30–60 seconds to wake up.
- **Runs are not permanent on free:** the SQLite file is on ephemeral disk
  — past runs disappear on restart/redeploy. To keep history, add a
  Render Disk (paid) or move to Postgres later.
- **Updating:** push a new commit to GitHub — Render redeploys automatically.
- **Never commit `.env`** or any API key. Keys live only in Render →
  Environment.
