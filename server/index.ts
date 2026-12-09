// Standalone server for the Render build.
// Bun.serve: serves the built React client (client/dist) as static files
// and exposes the pipeline as POST /api/* endpoints.
// Port comes from $PORT (Render sets it); defaults to 3000 locally.

import { z } from "zod";
import { GEMINI_MODEL, hasGeminiKey } from "./gemini";
import { attachmentInputSchema, deleteRun, executeStep, finalizeRun, getRun, listRuns, planRun } from "./pipeline";
import {
  createConversation,
  deleteConversation,
  getOtpDelivery,
  getSession,
  listConversations,
  requestOtp,
  signOutAccount,
  updateAccountName,
  verifyOtp,
  voiceReply,
  wipeWorkspace,
} from "./auth";

const DIST = new URL("../client/dist/", import.meta.url).pathname;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

async function serveStatic(pathname: string): Promise<Response | null> {
  const clean = pathname === "/" ? "/index.html" : pathname;
  const file = Bun.file(`${DIST}${clean}`);
  if (await file.exists()) {
    const ext = clean.slice(clean.lastIndexOf("."));
    return new Response(file, { headers: { "Content-Type": MIME[ext] ?? "application/octet-stream" } });
  }
  return null;
}

const planSchema = z.object({
  taskText: z.string().trim().min(5).max(2000),
  conversationId: z.number().int().positive().nullable().optional(),
  exampleKey: z.string().max(60).nullable().optional(),
  datasetCsv: z.string().max(60000).nullable().optional(),
  contextText: z.string().max(6000).nullable().optional(),
  attachment: attachmentInputSchema.nullable().optional(),
});

async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  hostname: "0.0.0.0",
  async fetch(req) {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/api/health" && req.method === "POST") {
        return json({ ok: true, gemini: hasGeminiKey, model: GEMINI_MODEL, mock: process.env.MOCK_AI === "1" });
      }
      if (url.pathname.startsWith("/api/") && req.method === "POST") {
        const body = await readJson(req);
        switch (url.pathname) {
          case "/api/planRun": {
            const args = planSchema.parse(body);
            return json(await planRun(args));
          }
          case "/api/executeStep": {
            const args = z.object({ runId: z.number().int().positive(), stepId: z.number().int().positive() }).parse(body);
            return json(await executeStep(args));
          }
          case "/api/finalizeRun": {
            const args = z.object({ runId: z.number().int().positive() }).parse(body);
            return json(await finalizeRun(args));
          }
          case "/api/listRuns": {
            const args = z.object({ limit: z.number().int().positive().max(50).optional() }).parse(body);
            return json(listRuns(args));
          }
          case "/api/getRun": {
            const args = z.object({ runId: z.number().int().positive() }).parse(body);
            return json(getRun(args));
          }
          case "/api/deleteRun": {
            const args = z.object({ runId: z.number().int().positive() }).parse(body);
            return json(deleteRun(args));
          }
          case "/api/requestOtp": {
            const args = z.object({ identifier: z.string().trim().min(3).max(120), kind: z.literal("email") }).parse(body);
            return json(await requestOtp(args));
          }
          case "/api/getOtpDelivery": {
            const args = z.object({ identifier: z.string().trim().min(3).max(120), kind: z.literal("email") }).parse(body);
            return json(getOtpDelivery(args));
          }
          case "/api/verifyOtp": {
            const args = z.object({
              identifier: z.string().trim().min(3).max(120),
              kind: z.literal("email"),
              code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code."),
              name: z.string().trim().max(60).nullable().optional(),
            }).parse(body);
            return json(verifyOtp(args));
          }
          case "/api/getSession": {
            const args = z.object({ token: z.string().min(10).max(200) }).parse(body);
            return json(getSession(args));
          }
          case "/api/signOutAccount": {
            const args = z.object({ token: z.string().min(10).max(200) }).parse(body);
            return json(signOutAccount(args));
          }
          case "/api/updateAccountName": {
            const args = z.object({ token: z.string().min(10).max(200), name: z.string().trim().min(1).max(60) }).parse(body);
            return json(updateAccountName(args));
          }
          case "/api/createConversation": {
            const args = z.object({ title: z.string().trim().min(1).max(120).nullable().optional() }).parse(body);
            return json(createConversation(args));
          }
          case "/api/listConversations": {
            return json(listConversations());
          }
          case "/api/deleteConversation": {
            const args = z.object({ conversationId: z.number().int().positive() }).parse(body);
            return json(deleteConversation(args));
          }
          case "/api/voiceReply": {
            const args = z.object({
              message: z.string().trim().min(1).max(1000),
              view: z.string().max(40),
              composerText: z.string().max(500),
              activeRunStatus: z.string().max(20).nullable(),
              turns: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(500) })).max(8),
            }).parse(body);
            return json(await voiceReply(args));
          }
          case "/api/wipeWorkspace": {
            return json(wipeWorkspace());
          }
          default:
            return json({ error: `Unknown API route: ${url.pathname}` }, 404);
        }
      }
      if (req.method === "GET") {
        // Static client (SPA fallback to index.html for unknown paths).
        const direct = await serveStatic(url.pathname);
        if (direct) return direct;
        const index = Bun.file(`${DIST}index.html`);
        if (await index.exists()) {
          return new Response(index, { headers: { "Content-Type": "text/html; charset=utf-8" } });
        }
        return new Response(
          "Client not built yet. Run `bun run build` first (see README.md).",
          { status: 503, headers: { "Content-Type": "text/plain" } },
        );
      }
      return json({ error: "Method not allowed" }, 405);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[api] ${req.method} ${url.pathname}: ${message}`);
      return json({ error: message }, 400);
    }
  },
});

console.log(`Multi-Agent Orchestra listening on http://0.0.0.0:${server.port} (Gemini key set: ${hasGeminiKey}, model: ${GEMINI_MODEL})`);
