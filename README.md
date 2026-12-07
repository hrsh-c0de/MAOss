
# Multi-Agent Orchestra — Standalone (Render-deployable)

One task in, a finished report out. The Manager breaks a task into
subtasks, Research, Data, Coding and Analysis agents do their parts in
sequence — each building on the last one's accepted output — Validation
checks the work, and you get one combined report with charts, tables
and code.

This is the **standalone** version of the app that was built inside Muse.
The Muse version cannot deploy to Render as-is: its server used Muse
platform services (`@hatch/space-sdk`, built-in AI, web search and
database) that do not exist outside Muse. This folder replaces them:

| Muse version | This version |
| --- | --- |
| `ctx.inference` (built-in AI) | Google Gemini API (`GEMINI_API_KEY`) |
| `ctx.tool.web_search` | DuckDuckGo HTML search (free, no key); Tavily if `TAVILY_API_KEY` is set |
| `ctx.db` (Drizzle) | SQLite file via `bun:sqlite` (`./data/orchestra.db`) |
| `ctx.blobs` (file previews) | Attached image/PDF bytes stored in the SQLite row |
| Muse hosting | Bun server serves the React client + `/api/*` pipeline |

Everything else is the same: the same 6 examples, the same matte dark
navy pro design, the same pipeline UI, attach-any-file, live run log,
final report with charts/tables and a downloadable `.md` report.

## What is in this folder

- `client/` — React 19 + Vite + Tailwind frontend (`src/App.tsx`,
  `src/examples.ts`, `src/theme.css`, `src/attachments.ts`)
- `server/` — Bun server (`index.ts` serves the client + `/api/*`,
  `pipeline.ts` runs the agents step by step, `gemini.ts`,
  `search.ts`, `csv.ts`, `db.ts`)
- `drizzle/` — the original SQL migrations (reference; the server
  creates the same tables itself on first run)
- `Dockerfile`, `render.yaml` — Render deploy
- `DEPLOY.md` — the exact Render steps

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

Set the key (macOS/Linux — on Windows PowerShell use `$env:GEMINI_API_KEY="..."`):

```
export GEMINI_API_KEY="paste-your-key-here"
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
- **No sign-in:** anyone with the Render link can run the orchestra and
  see past runs. Do not put private data in it.
=======
# MAOss
