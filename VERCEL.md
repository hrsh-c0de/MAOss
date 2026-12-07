# Vercel — read this before trying it

**Use Render for this project (see DEPLOY.md). Vercel is not a good fit
for this standalone build, and that is deliberate, not an oversight.**

Why: this folder is a long-running Bun server (`bun server/index.ts`) that
serves the React client *and* runs the agent pipeline over HTTP, keeping
runs in a local SQLite file (`./data/orchestra.db`). Vercel is serverless:
it does not run a persistent Bun server, and it has no writable local disk
for SQLite, so the `/api/*` pipeline and past runs would not work there
as-is. Your friend's Vercel link (multi-agent-orchestra-s9u2.vercel.app)
is a different build — most likely a Next.js / serverless app — not this
Bun + SQLite server.

If you really want Vercel, the server would need to be rewritten as
Vercel Serverless Functions with an external database (e.g. Postgres) and
an external file store — that rewrite is not included in this folder.
Render (Docker or the Bun Web Service in `render.yaml`) runs this folder
exactly as tested locally, which is why DEPLOY.md uses Render.
