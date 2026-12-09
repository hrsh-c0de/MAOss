// Google Gemini client (replaces ctx.inference from the Muse app).
// API key comes ONLY from the GEMINI_API_KEY environment variable —
// never hardcode a key. Model defaults to gemini-3.8-flash;
// override with GEMINI_MODEL. gemini-2.0-flash was retired (1 Jun 2026)
// and returns 404 "no longer available", which used to kill every run
// at Manager planning — see the fallback in completeJsonWithImages below.
// gemini-3.8-flash can also return 503 "high demand" / 429 when overloaded
// (seen live 9 Dec 2026: 3 tries within 1 second, all 503, no steps, no
// report). Later the same day the free-tier quota was exhausted instead:
// gemini-3.6-flash returned 429 "Quota exceeded ... limit: 20" with
// "Please retry in 18h31m", and every agent step then burned its 3
// retries on the same dead model, so all 5 live runs failed with
// 0 reports delivered.
//
// QUOTA FIX (9 Dec 2026, v31): the model chain below is tried ONE
// attempt per model, never retried on the same model. A 429 quota
// error is NOT retried at all — it means the daily allowance for
// that model is spent, and hammering it only wastes time. After the
// chain is exhausted the call throws QuotaExhaustedError, and the
// pipeline (server/pipeline.ts) completes the step with a
// deterministic local fallback built from the run's real inputs
// (web search results, the attached dataset's computed statistics,
// the attached file's text) instead of failing the run. The
// fallback output and the run log say plainly that AI was
// unavailable and the step used the local fallback, so a completed
// report is never passed off as AI-written.
//
// MOCK_AI=1 is a LOCAL-TEST-ONLY stub: it returns deterministic canned
// outputs so the pipeline can be tested end-to-end without a real key.
// It is NOT the real path and must never be set on Render.

import { GoogleGenerativeAI } from "@google/generative-ai";
import type { z } from "zod";

export const GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";
// Fallback if the configured model is retired / returns 404.
// gemini-3.6-flash is Google's official replacement for gemini-2.0-flash.
export const GEMINI_FALLBACK_MODEL = "gemini-3.6-flash";
// Third model in the chain: gemini-3.5-flash-lite, a separate GA model
// with its own free-tier allowance. NOTE: gemini-2.5-flash is NOT used
// — Google deprecated it on 1 Dec 2026 and now routes it to
// gemini-3.5-flash-lite anyway, so calling 2.5-flash would just be
// another call to the same lite model.
export const GEMINI_THIRD_MODEL = "gemini-3.5-flash-lite";

// The full chain, in order, de-duplicated: primary (Render env or
// 3.8-flash), the other of 3.8/3.6-flash, then 3.5-flash-lite.
export const GEMINI_MODEL_CHAIN: string[] = Array.from(
  new Set([GEMINI_MODEL, GEMINI_FALLBACK_MODEL, GEMINI_THIRD_MODEL]),
);

// Thrown when every model in the chain answered with a quota error.
// The pipeline catches this and completes the step locally instead
// of retrying a dead quota. `retryAfter` is Google's own "retry in"
// text, if it gave one (e.g. "18h31m58s").
export class QuotaExhaustedError extends Error {
  retryAfter: string | null;
  constructor(message: string, retryAfter: string | null = null) {
    super(message);
    this.name = "QuotaExhaustedError";
    this.retryAfter = retryAfter;
  }
}

export function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    err instanceof QuotaExhaustedError ||
    /quota exceeded|quota_exceeded|exceed.*quota|limit:\s*20|please retry in/i.test(msg)
  );
}

export function isAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /400|401|403|api key not valid|invalid.*(api.?key|key)|permission denied|api_key_invalid/i.test(msg);
}

export function extractRetryAfter(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : String(err);
  const m = msg.match(/retry in\s+([0-9hms.]+)/i) ?? msg.match(/retry_after[^0-9]*([0-9.]+)\s*s/i);
  if (m) return m[1];
  const seconds = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/);
  return seconds ? `${seconds[1]}s` : null;
}

function isModelNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /404|not found|no longer available|models\/.*is not (available|found)|not supported/i.test(msg);
}

// 503 Service Unavailable / 429 Too Many Requests: the model is
// overloaded ("currently experiencing high demand"), usually temporary.
// Unlike a 404 the model still exists, so this is a retryable overload,
// not a permanent failure — fall back and, if needed, wait and retry.
function isOverloadedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /503|429|service unavailable|too many requests|high demand|overloaded|rate.?limit/i.test(msg);
}

export const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY);

function mockOutput(kind: string, prompt = ""): Record<string, unknown> {
  // Canned, schema-shaped outputs used only when MOCK_AI=1.
  if (kind === "plan") {
    return {
      summary: "[MOCK] Manager planned the task into Research, Data, Coding and Analysis.",
      subtasks: [
        { agent: "Research", objective: "Gather the facts and sources this task needs." },
        { agent: "Data", objective: "Structure the key numbers into figures, tables and charts." },
        { agent: "Coding", objective: "Write a short Python script that reproduces the key figures." },
        { agent: "Analysis", objective: "Interpret the results and recommend concrete next steps." },
      ],
      successCriteria: ["Report covers the task", "Numbers are consistent", "Code uses the real figures"],
    };
  }
  if (kind === "research") {
    return {
      findings: [
        { title: "[MOCK] Key fact one", detail: "Mock research finding for local testing.", sourceTitle: null, sourceUrl: null },
        { title: "[MOCK] Key fact two", detail: "A second mock finding for local testing.", sourceTitle: null, sourceUrl: null },
      ],
      keyPoints: ["Mock point one", "Mock point two"],
    };
  }
  if (kind === "data") {
    return {
      figures: [
        { label: "Mock total", value: "100", note: "Mock figure for local testing" },
        { label: "Mock average", value: "50", note: "Mock figure for local testing" },
      ],
      tables: [{ title: "Mock table", columns: ["Item", "Value"], rows: [["A", "50"], ["B", "50"]] }],
      charts: [{ title: "Mock chart", type: "bar", unit: "units", data: [{ label: "A", value: 50 }, { label: "B", value: 50 }] }],
      notes: ["Mock data output — local test only."],
    };
  }
  if (kind === "coding") {
    // Embed real numbers from the Data Agent's output so the Coding
    // validation — code must contain >= 2 Data numbers — passes, exactly
    // as a good real model output would. Take them from the Data section
    // of the prompt specifically: the whole prompt also carries Research
    // search snippets whose numbers (prices, IDs, dates) are not Data
    // figures, and grabbing the first numbers in the prompt can fill the
    // script with those instead (that made mock runs fail Coding).
    const dataAt = prompt.indexOf("--- Output of the Data Agent");
    const dataSection =
      dataAt >= 0
        ? prompt.slice(dataAt)
        : prompt;
    const nums = Array.from(
      new Set((dataSection.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => Number.isFinite(n) && Math.abs(n) >= 10)),
    ).slice(0, 6);
    const shown = nums.length > 0 ? nums : [50, 50];
    return {
      language: "python",
      code: `# Mock script (local test only)\nvalues = [${shown.join(", ")}]\nprint('Total:', sum(values))\nprint('Average:', round(sum(values) / len(values), 1))\n`,
      explanation: "Mock coding output for local testing.",
      usesOutputs: ["Data"],
    };
  }
  if (kind === "analysis") {
    return {
      headline: "[MOCK] The mock run completed cleanly.",
      insights: [
        { title: "Mock insight", detail: "Mock analysis for local testing." },
        { title: "Mock priority", detail: "Check the real run once a Gemini key is set." },
      ],
      recommendations: ["Set GEMINI_API_KEY and re-run for real results."],
      limitations: ["This output was produced by the MOCK_AI stub, not Gemini."],
    };
  }
  if (kind === "voice") {
    return {
      reply: "[MOCK] Got it — I put that in the task box for you. Say start task when you are ready.",
      action: "fill_task",
      taskText: prompt.includes("USER JUST SAID") ? "Mock task from voice" : null,
      view: null,
      followUp: true,
    };
  }
  if (kind === "image") {
    return { description: "[MOCK] An attached image (mock description).", extractedText: "", dataPoints: [] };
  }
  // final
  return {
    title: "[MOCK] Mock final report",
    summary: "Mock final report produced by the local-test stub.",
    highlights: ["Mock highlight one", "Mock highlight two"],
    sections: [
      { heading: "What was done", body: "Mock sections for local testing." },
      { heading: "Next steps", body: "Set GEMINI_API_KEY and re-run for real results." },
    ],
  };
}

export async function completeJson<T>(
  kind: string,
  prompt: string,
  schema: z.ZodType<T>,
  image?: { dataBase64: string; mimeType: string },
): Promise<T> {
  return completeJsonWithImages(kind, prompt, schema, image ? [image] : undefined);
}

// --- Parse the model's JSON, tolerantly (plan kind only) -----------------
// Live failure 9 Dec 2026 (gemini-3.6-flash, ~9s planning): the model
// returned a plan missing `summary` (string) and `successCriteria`
// (array), so strict schema.parse threw a Zod invalid_type error and
// the run died at Manager planning with 0/0 steps. A missing field is
// not a failed plan — fill defaults instead of failing.
// Also handle: markdown fences, extra prose around the JSON, the plan
// wrapped in { plan: {...} }, and alternative field names.
export function extractJson(raw: string): unknown {
  let s = raw.trim();
  // Strip markdown fences (```json ... ``` or ``` ... ```), possibly
  // with prose before/after them.
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    // Extra text around the JSON object: take first { ... last }.
    const start = s.indexOf("{");
    const end = s.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(s.slice(start, end + 1));
    }
    throw new Error(`Gemini returned text that was not valid JSON: ${s.slice(0, 200)}`);
  }
}

function taskTextFromPrompt(p: string): string {
  const m = p.match(/TASK:\s*([^\n]+)/);
  return m ? m[1].trim() : "the task";
}

export function normalizePlanRaw(parsed: unknown, p: string): Record<string, unknown> {
  let obj: Record<string, unknown> =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  // Plan wrapped in a single nested object: { plan: {...} } etc.
  for (const key of ["plan", "result", "output", "data"]) {
    const nested = obj[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const n = nested as Record<string, unknown>;
      if (n.subtasks || n.steps || n.tasks || n.summary) {
        obj = n;
        break;
      }
    }
  }
  const taskText = taskTextFromPrompt(p);
  const pickStr = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return undefined;
  };
  const pickArr = (...keys: string[]): unknown[] | undefined => {
    for (const k of keys) {
      const v = obj[k];
      if (Array.isArray(v)) return v;
      if (typeof v === "string" && v.trim()) return [v.trim()];
    }
    return undefined;
  };
  // summary: fall back to the task text / first step title.
  const rawSteps = pickArr("subtasks", "steps", "tasks", "plan");
  const firstStepTitle =
    rawSteps && rawSteps.length > 0 && typeof rawSteps[0] === "object" && rawSteps[0] !== null
      ? (rawSteps[0] as Record<string, unknown>).objective ??
        (rawSteps[0] as Record<string, unknown>).description ??
        (rawSteps[0] as Record<string, unknown>).title
      : undefined;
  const summary =
    pickStr("summary", "overview", "description", "planSummary", "title") ??
    (typeof firstStepTitle === "string" && firstStepTitle.trim()
      ? firstStepTitle.trim()
      : `Plan for: ${taskText}`);
  // successCriteria: derive from steps, else a generic default.
  let successCriteria = (pickArr("successCriteria", "success_criteria", "criteria", "goals", "success") ?? [])
    .map((c) => (typeof c === "string" ? c.trim() : typeof c === "object" && c !== null ? String((c as Record<string, unknown>).criterion ?? (c as Record<string, unknown>).text ?? "") : ""))
    .filter(Boolean)
    .slice(0, 6);
  if (successCriteria.length === 0) {
    successCriteria = ["Complete all planned steps and deliver a final report"];
  }
  // subtasks: normalise alternative agent/objective key names.
  const validAgents = ["Research", "Data", "Coding", "Analysis"] as const;
  const subtasks = (rawSteps ?? [])
    .map((s) => {
      if (typeof s !== "object" || s === null) return null;
      const o = s as Record<string, unknown>;
      const agentRaw = String(o.agent ?? o.role ?? o.type ?? o.name ?? "");
      const agent = validAgents.find((a) => new RegExp(`^${a}$`, "i").test(agentRaw)) ??
        validAgents.find((a) => agentRaw.toLowerCase().includes(a.toLowerCase()));
      const objective = [o.objective, o.description, o.task, o.title, o.text]
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .find(Boolean);
      if (!agent || !objective) return null;
      return { agent, objective };
    })
    .filter((s): s is { agent: (typeof validAgents)[number]; objective: string } => s !== null);
  return { summary, subtasks, successCriteria };
}

export async function completeJsonWithImages<T>(
  kind: string,
  prompt: string,
  schema: z.ZodType<T>,
  images?: { dataBase64: string; mimeType: string }[],
): Promise<T> {
  if (process.env.MOCK_AI === "1") {
    return schema.parse(mockOutput(kind, prompt)) as T;
  }
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error(
      "GEMINI_API_KEY is not set. Add it in Render → Environment (or in a local .env file) and restart the service.",
    );
  }
  const ai = new GoogleGenerativeAI(key);
  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [{ text: prompt }];
  for (const image of images ?? []) {
    parts.push({ inlineData: { data: image.dataBase64, mimeType: image.mimeType } });
  }
  async function generateWith(modelName: string): Promise<string> {
    const model = ai.getGenerativeModel({
      model: modelName,
      generationConfig: { responseMimeType: "application/json", temperature: 0.7 },
    });
    const result = await model.generateContent({ contents: [{ role: "user", parts }] });
    return result.response.text();
  }
  // QUOTA FIX: try each model in the chain ONCE, in order. A quota
  // error (429 "Quota exceeded") is never retried on the same model —
  // the day's allowance for that model is spent — and there is no
  // 10-second re-try of a dead quota either. If every model answers
  // with a quota error, throw QuotaExhaustedError so the pipeline can
  // complete the step with its local fallback instead of failing.
  let text: string | null = null;
  let effectiveModel = GEMINI_MODEL;
  let lastErr: unknown = null;
  let quotaRetryAfter: string | null = null;
  for (const modelName of GEMINI_MODEL_CHAIN) {
    try {
      text = await generateWith(modelName);
      effectiveModel = modelName;
      break;
    } catch (err) {
      lastErr = err;
      const reason = isQuotaError(err)
        ? "quota exhausted"
        : isAuthError(err)
          ? "rejected the API key"
          : isModelNotFoundError(err)
            ? "unavailable"
            : isOverloadedError(err)
              ? "overloaded"
              : "failed";
      console.warn(
        `[gemini] Model ${modelName} ${reason} (${err instanceof Error ? err.message.slice(0, 200) : err}); trying the next model in the chain.`,
      );
      if (isQuotaError(err)) quotaRetryAfter = extractRetryAfter(err) ?? quotaRetryAfter;
      // A bad key fails identically on every model — stop the chain now.
      if (isAuthError(err)) break;
    }
  }
  if (text == null) {
    if (quotaRetryAfter != null || (lastErr != null && isQuotaError(lastErr))) {
      throw new QuotaExhaustedError(
        `Gemini free-tier quota is exhausted for every model in the chain (${GEMINI_MODEL_CHAIN.join(", ")}). Google said to retry in ${quotaRetryAfter ?? "about a day"}.`,
        quotaRetryAfter,
      );
    }
    throw lastErr;
  }

  // Parse + validate. For the plan kind, a validation failure gets ONE
  // retry with a stricter prompt — but only when the failure was bad
  // JSON/schema, never when the model call itself failed with a quota
  // or overload error (that would burn another quota call for nothing).
  // If both attempts fail, the pipeline's defaultPlan fallback takes
  // over and is persisted.
  const strictPlanSuffix = `\n\nSTRICT OUTPUT RULES — READ CAREFULLY: Return ONLY valid JSON, no markdown fences, no explanation, no extra text before or after the JSON. The JSON must have exactly these fields: "summary" (string, required — one sentence describing the plan), "successCriteria" (array of strings, required — at least 1, at most 6), "subtasks" (array of 2-4 objects, each with "agent" exactly one of "Research", "Data", "Coding", "Analysis" and "objective" a string). Example shape: {"summary": "...", "successCriteria": ["..."], "subtasks": [{"agent": "Research", "objective": "..."}]}`;
  return parseWithRetryStrict(text, prompt, true);

  async function parseWithRetryStrict(rawText: string, currentPrompt: string, allowRetry: boolean): Promise<T> {
    let parsed: unknown;
    try {
      parsed = extractJson(rawText);
    } catch (err) {
      if (kind === "plan" && allowRetry) {
        console.warn(`[gemini] Plan response was not valid JSON; retrying once with stricter prompt.`);
        return parseWithRetryStrict(await generateStrict(currentPrompt), currentPrompt, false);
      }
      throw err;
    }
    const candidate = kind === "plan" ? normalizePlanRaw(parsed, currentPrompt) : parsed;
    try {
      return schema.parse(candidate) as T;
    } catch (err) {
      if (kind === "plan" && allowRetry) {
        console.warn(
          `[gemini] Plan failed schema validation (${err instanceof Error ? err.message.slice(0, 300) : err}); retrying once with stricter prompt.`,
        );
        return parseWithRetryStrict(await generateStrict(currentPrompt), currentPrompt, false);
      }
      throw err;
    }
  }

  async function generateStrict(currentPrompt: string): Promise<string> {
    const strictPrompt = currentPrompt + strictPlanSuffix;
    const model = ai.getGenerativeModel({
      model: effectiveModel,
      generationConfig: { responseMimeType: "application/json", temperature: 0.7 },
    });
    try {
      const result = await model.generateContent({ contents: [{ role: "user", parts: [{ text: strictPrompt }, ...(images ?? []).map((image) => ({ inlineData: { data: image.dataBase64, mimeType: image.mimeType } }))] }] });
      return result.response.text();
    } catch (err) {
      // A quota/overload error on the strict retry is terminal for
      // this call: do not burn another model call on it. The
      // pipeline falls back to the standard plan / local fallback.
      if (isQuotaError(err)) {
        throw new QuotaExhaustedError(
          `Gemini free-tier quota is exhausted (${effectiveModel}). Google said to retry in ${extractRetryAfter(err) ?? "about a day"}.`,
          extractRetryAfter(err),
        );
      }
      throw err;
    }
  }
}
