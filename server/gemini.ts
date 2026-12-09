// Google Gemini client (replaces ctx.inference from the Muse app).
// API key comes ONLY from the GEMINI_API_KEY environment variable —
// never hardcode a key. Model defaults to gemini-3.8-flash;
// override with GEMINI_MODEL. gemini-2.0-flash was retired (1 Jun 2026)
// and returns 404 "no longer available", which used to kill every run
// at Manager planning — see the fallback in completeJsonWithImages below.
// gemini-3.8-flash can also return 503 "high demand" / 429 when overloaded
// (seen live 9 Dec 2026: 3 tries within 1 second, all 503, no steps, no
// report). That is treated the same as a retired model for fallback:
// retry with gemini-3.6-flash, and if the fallback is also overloaded,
// wait ~10 seconds and retry the fallback once more before failing.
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  let text: string;
  try {
    text = await generateWith(GEMINI_MODEL);
  } catch (err) {
    // Retired-model / overload resilience: if the configured model is gone
    // (404 / "no longer available") or overloaded (503 / 429 "high demand"),
    // retry once with the fallback model instead of failing the whole run
    // at Manager planning. If the fallback is also overloaded (503/429),
    // wait ~10 seconds and retry the fallback once more before failing —
    // overload spikes are usually temporary, and a 10-second pause is far
    // cheaper than losing the whole run.
    const retryable = isModelNotFoundError(err) || isOverloadedError(err);
    if (GEMINI_MODEL !== GEMINI_FALLBACK_MODEL && retryable) {
      const reason = isOverloadedError(err) ? "overloaded" : "unavailable";
      console.warn(
        `[gemini] Model ${GEMINI_MODEL} ${reason} (${err instanceof Error ? err.message.slice(0, 200) : err}); falling back to ${GEMINI_FALLBACK_MODEL}. Update GEMINI_MODEL in Render → Environment.`,
      );
      try {
        text = await generateWith(GEMINI_FALLBACK_MODEL);
      } catch (fallbackErr) {
        if (isOverloadedError(fallbackErr)) {
          console.warn(
            `[gemini] Fallback ${GEMINI_FALLBACK_MODEL} also overloaded (${fallbackErr instanceof Error ? fallbackErr.message.slice(0, 200) : fallbackErr}); waiting 10s and retrying the fallback once.`,
          );
          await sleep(10_000);
          text = await generateWith(GEMINI_FALLBACK_MODEL);
        } else {
          throw fallbackErr;
        }
      }
    } else {
      throw err;
    }
  }
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error(`Gemini returned text that was not valid JSON: ${cleaned.slice(0, 200)}`);
  }
  return schema.parse(parsed);
}
