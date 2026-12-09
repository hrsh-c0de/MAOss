# Multi-Agent Orchestra — Standalone v36 (Render-deployable)

The Manager breaks a task into
subtasks, Research, Data, Coding and Analysis agents do their parts in
sequence — each building on the last one's accepted output — Validation
checks the work, and you get one combined report with charts, tables
and code.

This is the **standalone v36** version of the app that was built inside
Muse. It matches the live Muse version (v36) — not the old v20 folder.
The Muse version cannot deploy to Render as-is: its server used Muse
platform services (`@hatch/space-sdk`, built-in AI, web search and
database) that do not exist outside Muse. This folder replaces them:

| Muse v36 | This version |
| --- | --- |
| `ctx.inference` (built-in AI) | Google Gemini API (`GEMINI_API_KEY`) |
| `ctx.tool.web_search` | DuckDuckGo HTML search (free, no key); Tavily if `TAVILY_API_KEY` is set |
| `ctx.db` (Drizzle) | SQLite file via `bun:sqlite` (`./data/orchestra.db`) |
| `ctx.blobs` (file previews) | Attached image/PDF bytes stored in the SQLite row |
| Muse hosting | Bun server serves the React client + `/api/*` pipeline |

## What is in v30 (all of this is in this folder)

- **Pipeline:** Manager → Research → Data → Coding → Analysis →
  Validation, live run log, final report with charts/tables/code,
  Download `.md` / Copy report, Resume run (passed steps are never
  re-done).
- **Examples:** 9 one-click tasks — student performance report,
  online store sales, household expenses, fitness training log,
  weekly shopping list, weekend trip plan, social media week plan,
  small business budget, exam revision plan.
- **Real-world default datasets:** online store sales (24 products),
  household expenses (30 spends) and fitness training log (20
  sessions) — view, edit and download each as CSV before running.
- **Attach any file:** CSV, Excel `.xlsx` (first sheet becomes a
  dataset), PDF, Word `.docx`, text files, images — click Attach or
  drag-and-drop onto the composer.
- **OTP sign-in (v36):** when the site opens, a login pop-up asks only
  for the user's **name and email address** — no phone number, no
  password, no Log in / Register tabs. A 6-digit verification code is
  sent privately to **that email** via Resend (`RESEND_API_KEY` +
  `OTP_EMAIL_FROM` in Render → Environment) and is **never shown on
  screen**. Enter the code from the mail and you're in; the login is
  saved for 30 days, so returning users go straight in. If no Resend
  key is set, no code can be sent — the sign-in box says so honestly
  and offers “Continue without signing in” (everything works without
  an account). There is no Muse-assistant delivery route on a
  standalone server.
- **Voice assistant ("Talk to Spark"):** mic button in the task box,
  browser speech-to-text, spoken replies, mute/stop, voice commands to
  go to pages / start tasks, and the final report summary read aloud. Talk to Spark is voice-only — there is no text input in the voice panel; typing belongs in the main task box.
  Tapping the mic starts listening directly (no getUserMedia "prime"
  step that can hang in an in-app browser view); if the mic is silently
  ignored you get a clear message within 6 seconds, and a listen that
  ends without hearing anything says so. Voice needs a browser with
  Web Speech support (Chrome / Edge work best). Inside the Muse app
  the mic uses the Muse app's microphone permission — allow it in the
  phone's Settings → Apps → Muse → Permissions → Microphone.
- **Settings:** editable display name, notification switches,
  workspace name, Danger zone (Delete all runs, Delete workspace —
  both are red because they permanently delete data), 8 themes with
  **Emerald Dark green as the default — the whole page fully dark green**, applied to the whole site
  including the top Platform bar.
- **Navigation:** sidebar with Workspace, Tasks (counters + search +
  filters), Conversations (working New Chat, search), Settings,
  Help/FAQ, Recent Chats, ⌘K search, and suggestion cards (Research a
  topic, Summarize a document, Analyze data, Create a learning plan).
- **Design:** classic clean 3D AI landing (real 3D render hero: glowing green glass neural core orb, six orbiting agent spheres), Emerald Dark green default, crisp at 4K,
  responsive on desktop and phone. Contact "Open in email app" opens
  your device's mail app (`mailto:`).

## What is in this folder

- `client/` — React 19 + Vite + Tailwind frontend (`src/App.tsx`,
  `src/examples.ts`, `src/theme.css`, `src/attachments.ts`,
  `src/voice.ts`, `src/api.ts`)
- `server/` — Bun server (`index.ts` serves the client + `/api/*`,
  `pipeline.ts` runs the agents step by step, `gemini.ts`,
  `search.ts`, `csv.ts`, `db.ts`, `auth.ts` for OTP / conversations /
  voice replies)
- `drizzle/` — SQL migrations (reference; the server creates the same
  tables itself on first run)
- `Dockerfile`, `render.yaml` — Render deploy
- `VERCEL.md` — why Vercel is not a good fit for this build
- `DEPLOY.md` — the exact Render steps
- `.env.example` — the environment variables (copy to `.env` locally)

## Run it locally

You need [Bun](https://bun.sh) and a free Google Gemini API key
([aistudio.google.com](https://aistudio.google.com) → Get API key).

Exact commands to paste, from this folder:

```
bun install
```

```
bun run build
```

Set the key (macOS/Linux — on Windows PowerShell use `$env:GEMINI_API_KEY="your-key"` instead):

```
export GEMINI_API_KEY="your-key"
```

```
bun run start
```

Then open http://localhost:3000

Check it is alive:

```
curl -X POST http://localhost:3000/api/health -H "Content-Type: application/json" -d '{}'
```

It should say `"gemini": true`.

## Try it without a key (local test only)

```
MOCK_AI=1 bun run start
```

With `MOCK_AI=1` every agent returns canned, clearly-labelled `[MOCK]`
outputs, so you can click through a whole run end to end. This is only
for testing the plumbing — **never set `MOCK_AI=1` on Render**, or every
run will be fake.

## Deploy to Render

See [DEPLOY.md](DEPLOY.md) — short version: Harsh creates the GitHub
repo `multi-agent-orchestra` himself, pushes this folder, creates a
Render Web Service from it, and sets `GEMINI_API_KEY` in Render →
Environment. No key is ever committed to the repo.

## Honest limitations

- **Real Gemini path not tested:** local tests used `MOCK_AI=1` only.
  No real Gemini key was used or tested, so the first real run needs a
  key in the environment and may hit Gemini free-tier limits.
- **Dockerfile not built** in this session (no Docker here); Render's
  Bun environment path in `render.yaml` is the tested route.
- **Render free tier:** the SQLite file lives on the service's disk,
  which is ephemeral on the free plan — past runs disappear if the
  service restarts or redeploys. That is fine for trying it out; for
  permanent history, attach a Render Disk or move runs to Postgres.
- **Gemini free tier** has rate limits; a full run makes 5–7 model calls
  and can take 1–3 minutes. If a step fails, tap **Resume run** — passed
  steps are never re-done.
- **Web search** uses DuckDuckGo HTML by default. It sometimes returns
  no results; the Research agent then says so and continues from the
  task context instead of inventing sources.
- **OTP needs Resend:** without `RESEND_API_KEY` + `OTP_EMAIL_FROM`
  set in Render → Environment, sign-in codes cannot be sent at all
  (the old v20 demo code shown on screen is gone — deliberately).
  Real email delivery was not tested in this build session (no Resend
  key was available here); test it on the live site with your own
  email after deploying, before telling users to sign in.
- **Voice** needs a speech-capable browser; some in-app webviews do not
  support it and will show a clear message instead of a dead button.
  Talk to Spark is voice-only in v30: no text box in the voice panel.
- **Scanned PDFs:** a PDF with no text layer is read page by page
  with Gemini vision (v22/v30) instead of failing as “corrupt”.
- **Resilience (v36):** if the Manager's planning call fails, the run
  still starts on a standard team plan; if combining the final report
  fails, the report is assembled directly from the agents' outputs.

## What is new in v36
- **Large files, any size:** no file is rejected for being big. CSVs stream in chunks (header + first 100 rows + evenly sampled rows, whole-file column averages and exact row count), PDFs read all pages in chunks, text/Word files stream in 256 KB chunks with head + samples + tail, large photos are downscaled to 1600 px. The composer shows a real upload progress percentage.
- **Properly formatted final report:** numbered "Key takeaways", a report meta strip (task / attached file / run / produced), a table of contents, numbered sections rendered as short paragraphs, bullet and numbered lists, labelled "Label: value" rows, Key Figures and Charts headings, and a Print / Save as PDF button next to Download (.md) and Copy.
- **No login page:** the OTP login is removed entirely. First open shows a simple form asking only for name and email (Gmail); the details are saved only in this browser, remembered for 30 days, no code is sent and nothing is verified. Returning visitors go straight in.
