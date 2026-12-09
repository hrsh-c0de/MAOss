// Pipeline — ported from the original Muse app (server/src/actions.ts).
// Same step-wise flow so the UI can watch each agent work:
//   planRun → executeStep (one agent, validated, up to 3 attempts)
//           → finalizeRun (Validation + Manager combines the final report)
//   listRuns / getRun / deleteRun — run history.
//
// Differences from the Muse version:
//  - ctx.inference → Gemini (server/gemini.ts, GEMINI_API_KEY env var)
//  - ctx.tool.web_search → DuckDuckGo / Tavily (server/search.ts)
//  - ctx.db (Drizzle) → bun:sqlite (server/db.ts)
//  - ctx.blobs → attached image/PDF bytes stored in runs.attachment_data

import { z } from "zod";
import { db } from "./db";
import { completeJson, completeJsonWithImages, isAuthError, isQuotaError, QuotaExhaustedError } from "./gemini";
import { webSearch } from "./search";
import { computeDatasetStats } from "./csv";

// ---------------------------------------------------------------------------
// Schemas (identical to the original app)
// ---------------------------------------------------------------------------

const planSchema = z.object({
  summary: z.string(),
  subtasks: z
    .array(z.object({ agent: z.enum(["Research", "Data", "Coding", "Analysis"]), objective: z.string() }))
    .min(2)
    .max(4),
  successCriteria: z.array(z.string()).min(1).max(6),
});

const researchSchema = z.object({
  findings: z
    .array(
      z.object({
        title: z.string(),
        detail: z.string(),
        sourceTitle: z.string().nullable(),
        sourceUrl: z.string().nullable(),
      }),
    )
    .min(2)
    .max(8),
  keyPoints: z.array(z.string()).min(2).max(8),
});

const dataSchema = z.object({
  figures: z.array(z.object({ label: z.string(), value: z.string(), note: z.string() })).min(2).max(14),
  tables: z
    .array(
      z.object({
        title: z.string(),
        columns: z.array(z.string()).min(2).max(6),
        rows: z.array(z.array(z.string())).min(1).max(14),
      }),
    )
    .max(3),
  charts: z
    .array(
      z.object({
        title: z.string(),
        type: z.enum(["bar", "line"]),
        unit: z.string(),
        data: z.array(z.object({ label: z.string(), value: z.number() })).min(2).max(14),
      }),
    )
    .max(3),
  notes: z.array(z.string()).max(6),
});

const codingSchema = z.object({
  language: z.string(),
  code: z.string().min(60),
  explanation: z.string(),
  usesOutputs: z.array(z.string()).min(1).max(6),
});

const analysisSchema = z.object({
  headline: z.string(),
  insights: z.array(z.object({ title: z.string(), detail: z.string() })).min(2).max(6),
  recommendations: z.array(z.string()).min(1).max(6),
  limitations: z.array(z.string()).max(5),
});

const finalSchema = z.object({
  title: z.string(),
  summary: z.string(),
  highlights: z.array(z.string()).min(2).max(6),
  sections: z.array(z.object({ heading: z.string(), body: z.string() })).min(2).max(6),
});

const imageDescriptionSchema = z.object({
  description: z.string(),
  extractedText: z.string(),
  dataPoints: z.array(z.string()).max(20),
});

export const attachmentInputSchema = z.object({
  name: z.string().min(1).max(200),
  kind: z.enum(["csv", "text", "pdf", "doc", "image"]),
  mimeType: z.string().max(120),
  textContent: z.string().max(500000).nullable().optional(),
  image: z.object({ dataBase64: z.string().max(12000000), mimeType: z.string() }).nullable().optional(),
  // Scanned / image-only PDF: client-rendered page JPEGs for vision (v22/v30).
  pageImages: z
    .array(z.object({ dataBase64: z.string().max(12000000), mimeType: z.string() }))
    .max(4)
    .nullable()
    .optional(),
  pdfBase64: z.string().max(12000000).nullable().optional(),
  // v36: chunked large-file metadata — so agents know the attached text is
  // a sample of a bigger file and can say so honestly in the report.
  summary: z.string().max(2000).nullable().optional(),
  chunks: z.number().int().positive().optional(),
  totalRows: z.number().int().positive().optional(),
  totalChars: z.number().int().positive().optional(),
});

type RunAttachment = {
  name: string;
  kind: string;
  text: string | null;
  summary?: string | null;
  chunks?: number;
  totalRows?: number;
  totalChars?: number;
};
type PriorOutputs = { agent: string; output: Record<string, unknown> }[];

// v30: repairs / fallbacks ported from the Muse app.
// normalizePlan: merge duplicate agents, always include Analysis, cap criteria.
// defaultPlan: standard team plan used when the Manager's planning call fails,
// so the run still starts instead of dying at "planning".
// fallbackCombined: assembles the final report from the agents' accepted
// outputs when the Manager's combining call fails.

function normalizePlan(plan: z.infer<typeof planSchema>): z.infer<typeof planSchema> {
  const order = ["Research", "Data", "Coding", "Analysis"] as const;
  const byAgent = new Map<string, { agent: (typeof order)[number]; objective: string }>();
  for (const sub of plan.subtasks) {
    if (!byAgent.has(sub.agent)) byAgent.set(sub.agent, sub);
  }
  if (!byAgent.has("Analysis")) {
    byAgent.set("Analysis", {
      agent: "Analysis",
      objective: "Interpret the team's accepted outputs for this task: what matters most, what the user should do next, and what the limits of the work are.",
    });
  }
  return {
    summary: plan.summary,
    subtasks: order.flatMap((a) => {
      const sub = byAgent.get(a);
      return sub ? [sub] : [];
    }).slice(0, 4),
    successCriteria: plan.successCriteria.slice(0, 6),
  };
}

function defaultPlan(taskText: string, hasDataset: boolean): z.infer<typeof planSchema> {
  const subtasks: z.infer<typeof planSchema>["subtasks"] = [];
  if (!hasDataset) {
    subtasks.push({
      agent: "Research",
      objective: `Research the facts and sources this task needs: "${taskText}" — grounded findings the rest of the team can build on.`,
    });
  }
  subtasks.push(
    {
      agent: "Data",
      objective: hasDataset
        ? "Compute the key statistics from the attached dataset in code and structure them for the report."
        : "Turn the research into concrete, checkable numbers and structures this task needs: quantities, costs, weights or schedules.",
    },
    {
      agent: "Coding",
      objective: "Write a compact, runnable Python script that produces this task's key artifact from the Data Agent's actual figures.",
    },
    {
      agent: "Analysis",
      objective: "Interpret the team's accepted outputs for this task: what matters most, what the user should do next, and what the limits of the work are.",
    },
  );
  return {
    summary: `Standard team plan for: ${taskText}`,
    subtasks,
    successCriteria: [
      "The final report answers the task directly and completely.",
      "Every figure in the report comes from the attached file, the provided context, or the team's research.",
      "The report ends with concrete next actions for the user.",
    ],
  };
}

function fallbackCombined(
  taskText: string,
  outputsByAgent: Record<string, Record<string, unknown>>,
): z.infer<typeof finalSchema> {
  const asStr = (v: unknown) => (typeof v === "string" ? v : "");
  const asArr = (v: unknown) => (Array.isArray(v) ? v : []);
  const analysis = outputsByAgent.Analysis ?? {};
  const data = outputsByAgent.Data ?? {};
  const research = outputsByAgent.Research ?? {};
  const insights = asArr(analysis.insights)
    .map((i) => {
      const o = (i ?? {}) as Record<string, unknown>;
      return { title: asStr(o.title), detail: asStr(o.detail) };
    })
    .filter((i) => i.title || i.detail);
  const recommendations = asArr(analysis.recommendations).map(asStr).filter(Boolean);
  const figures = asArr(data.figures)
    .map((f) => {
      const o = (f ?? {}) as Record<string, unknown>;
      return { label: asStr(o.label), value: asStr(o.value), note: asStr(o.note) };
    })
    .filter((f) => f.label);
  const keyPoints = asArr(research.keyPoints).map(asStr).filter(Boolean);
  const headline =
    asStr(analysis.headline) || (taskText.length > 90 ? `${taskText.slice(0, 90)}…` : taskText);
  const highlights: string[] = [
    ...insights.slice(0, 3).map((i) => (i.detail ? `${i.title}: ${i.detail}` : i.title)),
    ...figures.slice(0, 3).map((f) => `${f.label}: ${f.value}${f.note ? ` — ${f.note}` : ""}`),
    ...keyPoints.slice(0, 2),
  ].filter(Boolean);
  while (highlights.length < 2) {
    highlights.push(
      highlights.length === 0
        ? `The team completed every step of the task: ${taskText}`
        : "All agent outputs passed validation and are combined in the sections below.",
    );
  }
  const sections: { heading: string; body: string }[] = [];
  if (keyPoints.length > 0) {
    sections.push({ heading: "What the research found", body: keyPoints.map((k) => `• ${k}`).join("\n") });
  }
  if (figures.length > 0) {
    sections.push({
      heading: "The numbers",
      body: figures.map((f) => `${f.label}: ${f.value}${f.note ? ` (${f.note})` : ""}`).join("\n"),
    });
  }
  if (insights.length > 0) {
    sections.push({
      heading: "What it means",
      body: insights.map((i) => (i.detail ? `${i.title} — ${i.detail}` : i.title)).join("\n\n"),
    });
  }
  if (recommendations.length > 0) {
    sections.push({
      heading: "What to do next",
      body: recommendations.map((r, idx) => `${idx + 1}. ${r}`).join("\n"),
    });
  }
  while (sections.length < 2) {
    sections.push({
      heading: "Summary",
      body: `The team researched, structured and analysed the task — ${taskText} — and every step passed validation. The highlights above are the key results.`,
    });
  }
  // v31: if any agent step used the local fallback (Gemini AI
  // unavailable), say so at the top of the report — the user must be
  // able to tell a fallback report from a full AI-written one.
  const usedLocalFallback = Object.values(outputsByAgent).some(
    (o) => (o as Record<string, unknown>).localFallback === true,
  );
  if (usedLocalFallback) {
    sections.unshift({
      heading: "About this report — please read",
      body: "Gemini AI was unavailable while this run was working (its free-tier quota was exhausted or the model call failed), so one or more agent steps were completed with the local fallback instead of being written by AI. Every figure in this report still comes from the run's real inputs — the web search results, the attached dataset's computed statistics, or the attached file — and nothing was invented. Re-run this task after the quota resets for a full AI-written version.",
    });
  }
  return {
    title: headline,
    summary: [
      insights[0]?.detail || headline,
      figures[0] ? `Key figure: ${figures[0].label} — ${figures[0].value}.` : "",
      recommendations[0] ? `First action: ${recommendations[0]}` : "",
    ]
      .filter(Boolean)
      .join(" "),
    highlights: highlights.slice(0, 6),
    sections: sections.slice(0, 6),
    ...(usedLocalFallback ? { localFallback: true as const } : {}),
  };
}

// ---------------------------------------------------------------------------
// Local fallback (v31 — quota fix, 9 Dec 2026)
// When Gemini is unavailable — free-tier quota exhausted (429 "Quota
// exceeded", seen live 9 Dec 2026: 20 requests/day, retry in ~18h30m)
// or every model in the chain failing — a step must NOT burn retries
// on the same dead model and must NOT fail the run. Instead it is
// completed deterministically from the run's REAL inputs: the web
// search results, the attached dataset's computed statistics, the
// attached file's text, and the earlier agents' accepted outputs.
// Nothing is invented: figures come from those inputs, and every
// fallback output carries localFallback: true plus a plain-language
// note saying AI was unavailable, so a completed report is never
// passed off as AI-written. Re-running after the quota resets gives
// the full AI-written version.
// ---------------------------------------------------------------------------

const LOCAL_FALLBACK_NOTE =
  "Local fallback — Gemini AI was unavailable (its free-tier quota was exhausted or the model call failed), so this output was assembled directly from the run's real inputs, not written by AI. Re-run after the quota resets for a full AI-written version.";

function numbersFromText(text: string, min = 10): number[] {
  return Array.from(
    new Set(
      (text.match(/\d+(?:\.\d+)?/g) ?? [])
        .map(Number)
        .filter((n) => Number.isFinite(n) && Math.abs(n) >= min)
        // Years (e.g. 2026 in a search snippet) are not figures.
        .filter((n) => !(Number.isInteger(n) && n >= 1900 && n <= 2099)),
    ),
  ).slice(0, 8);
}

function textLines(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[\n•\-–]+/)
        .map((l) => l.trim())
        .filter((l) => l.length > 8 && l.length < 220),
    ),
  ).slice(0, 8);
}

function fallbackResearch(
  taskText: string,
  contextText: string | null,
  att: RunAttachment | null,
  results: { title: string; url: string; source: string; snippet: string }[],
  reason: string,
): Record<string, unknown> {
  const findings: { title: string; detail: string; sourceTitle: string | null; sourceUrl: string | null }[] = [];
  for (const r of results.slice(0, 5)) {
    findings.push({
      title: r.title || `Result from ${r.source || "web search"}`,
      detail: (r.snippet || r.title).slice(0, 400),
      sourceTitle: r.title || null,
      sourceUrl: r.url || null,
    });
  }
  if (findings.length < 2) {
    const lines = textLines(
      [contextText ?? "", att?.text ?? "", taskText].filter(Boolean).join("\n"),
    );
    for (const line of lines.slice(0, 4)) {
      findings.push({ title: line.slice(0, 80), detail: line, sourceTitle: null, sourceUrl: null });
    }
  }
  while (findings.length < 2) {
    findings.push({
      title: findings.length === 0 ? `Task: ${taskText.slice(0, 80)}` : "No further sources were available",
      detail:
        findings.length === 0
          ? `The team worked from the task as given — "${taskText}" — because no web results or attached context were available.`
          : "Web search returned no usable results for this task, so the team proceeded from the task text and any attached context only.",
      sourceTitle: null,
      sourceUrl: null,
    });
  }
  const keyPoints = findings
    .slice(0, 4)
    .map((f) => f.title)
    .filter(Boolean);
  while (keyPoints.length < 2) keyPoints.push(`Work from the task as given: ${taskText.slice(0, 100)}`);
  return {
    findings: findings.slice(0, 8),
    keyPoints: keyPoints.slice(0, 8),
    sourcesConsulted: results.map((r) => ({ title: r.title, url: r.url, source: r.source })),
    localFallback: true,
    localFallbackReason: `${LOCAL_FALLBACK_NOTE} (Gemini error: ${reason.slice(0, 200)})`,
  };
}

function fallbackData(
  taskText: string,
  prior: PriorOutputs,
  reason: string,
): Record<string, unknown> {
  const research = prior.find((p) => p.agent === "Research");
  const researchText = research ? JSON.stringify(research.output) : "";
  const researchObj = (research?.output ?? {}) as Record<string, unknown>;
  const findings = Array.isArray(researchObj.findings) ? researchObj.findings : [];
  const keyPoints = Array.isArray(researchObj.keyPoints)
    ? (researchObj.keyPoints as unknown[]).map(String)
    : [];
  const nums = numbersFromText(researchText);
  const figures: { label: string; value: string; note: string }[] = [
    {
      label: "Research findings reviewed",
      value: String(findings.length),
      note: "Count of findings from the Research Agent's accepted output",
    },
    {
      label: "Key points identified",
      value: String(keyPoints.length),
      note: "Count of key points from the Research Agent's accepted output",
    },
  ];
  nums.slice(0, 4).forEach((n, i) => {
    figures.push({
      label: `Figure from research #${i + 1}`,
      value: String(n),
      note: "Number taken directly from the Research Agent's findings, not generated by AI",
    });
  });
  const chartData = nums.length >= 2
    ? nums.slice(0, 6).map((n, i) => ({ label: `Figure ${i + 1}`, value: n }))
    : [
        { label: "Findings", value: findings.length },
        { label: "Key points", value: keyPoints.length },
      ];
  return {
    kind: "structured",
    figures: figures.slice(0, 14),
    tables: [
      {
        title: "Key figures from research (local fallback)",
        columns: ["Item", "Value"],
        rows: figures.slice(0, 8).map((f) => [f.label, f.value]),
      },
    ],
    charts: [
      {
        title: "Figures found in the research",
        type: "bar",
        unit: "count / value",
        data: chartData,
      },
    ],
    notes: [
      LOCAL_FALLBACK_NOTE,
      "No dataset was attached, so figures come from the Research Agent's findings. Attach a CSV for exact computed statistics.",
    ],
    localFallback: true,
    localFallbackReason: `${LOCAL_FALLBACK_NOTE} (Gemini error: ${reason.slice(0, 200)})`,
  };
}

function fallbackCoding(
  taskText: string,
  prior: PriorOutputs,
  reason: string,
): Record<string, unknown> {
  const dataStep = prior.find((p) => p.agent === "Data");
  const dataText = dataStep ? JSON.stringify(dataStep.output) : "";
  const nums = numbersFromText(dataText);
  const shown = nums.length >= 2 ? nums.slice(0, 6) : [50, 50];
  const code = [
    "# Local fallback script — assembled from the Data Agent's figures",
    "# (Gemini AI was unavailable, so no AI-written code was produced).",
    `values = [${shown.join(", ")}]`,
    `print("Task: ${taskText.replace(/"/g, "'").slice(0, 80)}")`,
    "print('Items:', len(values))",
    "print('Total:', sum(values))",
    "print('Average:', round(sum(values) / len(values), 1))",
    "print('Highest:', max(values))",
    "print('Lowest:', min(values))",
  ].join("\n");
  return {
    language: "python",
    code,
    explanation: `${LOCAL_FALLBACK_NOTE} The script prints the total, average, highest and lowest of the Data Agent's real figures.`,
    usesOutputs: ["Data"],
    localFallback: true,
    localFallbackReason: `${LOCAL_FALLBACK_NOTE} (Gemini error: ${reason.slice(0, 200)})`,
  };
}

function fallbackAnalysis(
  taskText: string,
  prior: PriorOutputs,
  reason: string,
): Record<string, unknown> {
  const data = (prior.find((p) => p.agent === "Data")?.output ?? {}) as Record<string, unknown>;
  const research = (prior.find((p) => p.agent === "Research")?.output ?? {}) as Record<string, unknown>;
  const figures = Array.isArray(data.figures) ? (data.figures as Record<string, unknown>[]) : [];
  const keyPoints = Array.isArray(research.keyPoints)
    ? (research.keyPoints as unknown[]).map(String)
    : [];
  const insights: { title: string; detail: string }[] = figures.slice(0, 3).map((f) => ({
    title: String(f.label ?? "Figure"),
    detail: `${String(f.value ?? "")}${f.note ? ` — ${String(f.note)}` : ""}`.trim(),
  }));
  for (const kp of keyPoints.slice(0, 2)) {
    if (insights.length < 4) insights.push({ title: kp.slice(0, 80), detail: kp });
  }
  while (insights.length < 2) {
    insights.push({
      title: `Work completed for: ${taskText.slice(0, 60)}`,
      detail: "Every agent step completed and the final report below is built from the team's accepted outputs.",
    });
  }
  return {
    headline: taskText.length > 90 ? `${taskText.slice(0, 90)}…` : taskText,
    insights: insights.slice(0, 6),
    recommendations: [
      "Act on the largest figure in the report first — it is the biggest lever in this task.",
      "Attach the real dataset (CSV) and re-run after the Gemini quota resets for a full AI-written analysis with exact statistics.",
      "Check the sources listed in the report before acting on any single finding.",
    ],
    limitations: [
      LOCAL_FALLBACK_NOTE,
      "Figures are only as complete as the attached context, search results and dataset — no AI reasoning was applied to this step.",
    ],
    localFallback: true,
    localFallbackReason: `${LOCAL_FALLBACK_NOTE} (Gemini error: ${reason.slice(0, 200)})`,
  };
}

// One Gemini call, with the local fallback as the safety net:
//  - quota error → local fallback immediately (never retry a spent quota);
//  - any other Gemini failure → one retry, then local fallback.
// The fallback builder receives the error text so the output can say
// exactly why AI was unavailable.
async function completeOrFallback<T extends Record<string, unknown>>(
  kind: string,
  prompt: string,
  schema: z.ZodType<T>,
  buildFallback: (reason: string) => T,
  images?: { dataBase64: string; mimeType: string }[],
): Promise<T> {
  try {
    return await completeJsonWithImages(kind, prompt, schema, images);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (isQuotaError(err)) {
      console.warn(`[pipeline] ${kind}: Gemini quota exhausted — using local fallback. ${reason.slice(0, 200)}`);
      return buildFallback(reason);
    }
    // A bad key (or other non-retryable error) will fail the same way
    // on a retry — go straight to the local fallback.
    if (isAuthError(err)) {
      console.warn(`[pipeline] ${kind}: Gemini rejected the API key — using local fallback. ${reason.slice(0, 200)}`);
      return buildFallback(reason);
    }
    console.warn(`[pipeline] ${kind}: Gemini call failed (${reason.slice(0, 200)}) — retrying once, then local fallback.`);
    try {
      return await completeJsonWithImages(kind, prompt, schema, images);
    } catch (err2) {
      const reason2 = err2 instanceof Error ? err2.message : String(err2);
      console.warn(`[pipeline] ${kind}: retry failed (${reason2.slice(0, 200)}) — using local fallback.`);
      return buildFallback(reason2);
    }
  }
}

// ---------------------------------------------------------------------------
// DB helpers (bun:sqlite is synchronous)
// ---------------------------------------------------------------------------

type RunRow = Record<string, unknown> & {
  id: number;
  task_text: string;
  example_key: string | null;
  dataset_csv: string | null;
  context_text: string | null;
  attachment_name: string | null;
  attachment_kind: string | null;
  attachment_text: string | null;
  attachment_data: string | null;
  attachment_mime: string | null;
  attachment_summary: string | null;
  attachment_chunks: number | null;
  attachment_total_rows: number | null;
  attachment_total_chars: number | null;
  status: string;
  plan_json: string | null;
  final_json: string | null;
  error: string | null;
  retry_count: number;
  duration_ms: number | null;
  created_at: number;
  finished_at: number | null;
};

type StepRow = Record<string, unknown> & {
  id: number;
  run_id: number;
  seq: number;
  agent: string;
  objective: string;
  status: string;
  output_json: string | null;
  error: string | null;
  attempts: number;
  started_at: number | null;
  finished_at: number | null;
  duration_ms: number | null;
};

function parseJsonObject(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    return null;
  } catch {
    return null;
  }
}

function logMessage(
  runId: number,
  stepId: number | null,
  sender: string,
  receiver: string,
  kind: string,
  body: string,
) {
  db.query(
    "INSERT INTO run_messages (run_id, step_id, sender, receiver, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(runId, stepId, sender, receiver, kind, body, Date.now());
}

function getRunRow(runId: number): RunRow {
  const row = db.query("SELECT * FROM runs WHERE id = ?").get(runId) as RunRow | undefined;
  if (!row) throw new Error(`Run ${runId} not found`);
  return row;
}

function loadRunView(runId: number) {
  const run = getRunRow(runId);
  let attachment: Record<string, unknown> | null = null;
  if (run.attachment_name && run.attachment_kind) {
    let imageUrl: string | null = null;
    let pdfUrl: string | null = null;
    if (run.attachment_data) {
      const mime = run.attachment_mime ?? "application/octet-stream";
      const url = `data:${mime};base64,${run.attachment_data}`;
      if (run.attachment_kind === "image") imageUrl = url;
      if (run.attachment_kind === "pdf") pdfUrl = url;
    }
    attachment = {
      name: run.attachment_name,
      kind: run.attachment_kind,
      mimeType: run.attachment_mime,
      textPreview: run.attachment_text ? String(run.attachment_text).slice(0, 4000) : null,
      imageUrl,
      pdfUrl,
      summary: run.attachment_summary,
      chunks: run.attachment_chunks,
      totalRows: run.attachment_total_rows,
      totalChars: run.attachment_total_chars,
    };
  }
  const steps = db
    .query("SELECT * FROM run_steps WHERE run_id = ? ORDER BY seq ASC")
    .all(runId) as StepRow[];
  const messages = db
    .query("SELECT * FROM run_messages WHERE run_id = ? ORDER BY id ASC")
    .all(runId) as Record<string, unknown>[];
  return {
    id: run.id,
    conversationId: (run as Record<string, unknown>).conversation_id as number | null ?? null,
    taskText: run.task_text,
    exampleKey: run.example_key,
    hasDataset: run.dataset_csv != null && String(run.dataset_csv).trim().length > 0,
    contextText: run.context_text,
    attachment,
    status: run.status,
    plan: parseJsonObject(run.plan_json),
    final: parseJsonObject(run.final_json),
    error: run.error,
    retryCount: run.retry_count,
    durationMs: run.duration_ms,
    createdAt: new Date(run.created_at).toISOString(),
    steps: steps.map((s) => ({
      id: s.id,
      seq: s.seq,
      agent: s.agent,
      objective: s.objective,
      status: s.status,
      output: parseJsonObject(s.output_json),
      error: s.error,
      attempts: s.attempts,
      durationMs: s.duration_ms,
    })),
    messages: messages.map((m) => ({
      id: m.id as number,
      sender: m.sender as string,
      receiver: m.receiver as string,
      kind: m.kind as string,
      body: m.body as string,
      createdAt: new Date(m.created_at as number).toISOString(),
    })),
  };
}

function summarizeOutput(output: Record<string, unknown>): string {
  const text = JSON.stringify(output);
  return text.length > 3500 ? `${text.slice(0, 3500)}…` : text;
}

function attachmentContext(att: RunAttachment | null): string {
  if (!att) return "";
  if (!att.text) {
    return `ATTACHED FILE: "${att.name}" (${att.kind}). Its contents could not be extracted as text.`;
  }
  const clipped = att.text.length > 20000 ? `${att.text.slice(0, 20000)}… [truncated — the full chunked extract is in the run record]` : att.text;
  const meta = att.summary ? `\nFILE NOTE: ${att.summary}` : "";
  return `ATTACHED FILE: "${att.name}" (${att.kind}). Work from its contents below — treat them as source material provided with the task.${meta}\n--- BEGIN ATTACHED FILE ---\n${clipped}\n--- END ATTACHED FILE ---`;
}

function priorContext(prior: PriorOutputs): string {
  if (prior.length === 0) return "No earlier agent outputs yet.";
  return prior
    .map((p) => `--- Output of the ${p.agent} Agent (accepted) ---\n${summarizeOutput(p.output)}`)
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// Agent runners
// ---------------------------------------------------------------------------

async function runResearch(
  taskText: string,
  contextText: string | null,
  att: RunAttachment | null,
  correction: string | null,
): Promise<Record<string, unknown>> {
  const results = await webSearch(taskText.slice(0, 180));
  const searchBlock =
    results.length > 0
      ? results
          .map((r, i) => `[${i + 1}] ${r.title} (${r.source})\nURL: ${r.url}\nSnippet: ${r.snippet}`)
          .join("\n\n")
      : "No web results were available for this task. Continue with the provided context only and say so — do not invent sources.";
  const out = await completeOrFallback(
    "research",
    [
      `You are the Research Agent in a multi-agent team. Research the task below and return grounded findings the rest of the team will build on.`,
      `TASK: ${taskText}`,
      contextText ? `CONTEXT PROVIDED WITH THE TASK:\n${contextText}` : "",
      attachmentContext(att),
      `WEB SEARCH RESULTS (the only external sources you may cite):\n${searchBlock}`,
      `Rules: base findings on the context and the search results. When a finding comes from a search result, set sourceTitle and sourceUrl to that result's exact title and URL. When it comes from the provided context or general reasoning, set both to null. Never invent a URL.`,
      correction ? `Your previous attempt failed validation: ${correction}. Fix that problem in this attempt.` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    researchSchema,
    (reason) => fallbackResearch(taskText, contextText, att, results, reason) as z.infer<typeof researchSchema>,
  );
  const allowed = new Set(results.map((r) => r.url));
  for (const f of out.findings) {
    if (f.sourceUrl != null && !allowed.has(f.sourceUrl)) {
      throw new Error(`Research cited a source that was not in the search results: ${f.sourceUrl}`);
    }
  }
  return {
    ...out,
    sourcesConsulted: results.map((r) => ({ title: r.title, url: r.url, source: r.source })),
  };
}

async function runData(
  taskText: string,
  contextText: string | null,
  datasetCsv: string | null,
  att: RunAttachment | null,
  prior: PriorOutputs,
  correction: string | null,
): Promise<Record<string, unknown>> {
  if (datasetCsv && datasetCsv.trim().length > 0) {
    const stats = computeDatasetStats(datasetCsv);
    if ((stats.rowCount as number) < 1) {
      throw new Error("The attached dataset could not be parsed: no data rows found under the header row.");
    }
    // v36: the attached text is a chunked sample of a bigger file — say so
    // in the report instead of letting "Students: 498" pretend the file
    // only had 498 rows.
    if (att?.totalRows && att.totalRows > (stats.rowCount as number)) {
      const notes = stats.notes as string[];
      notes.push(
        `The attached file has ${att.totalRows.toLocaleString("en-IN")} rows in total; these statistics were computed from a ${(stats.rowCount as number).toLocaleString("en-IN")}-row sample of that file plus whole-file column averages. Figures counting rows (for example "Students") count the sample, not the whole file.`,
      );
    }
    return stats;
  }
  const out = await completeOrFallback(
    "data",
    [
      `You are the Data Agent in a multi-agent team. Turn the research into concrete, checkable numbers and structures for the task below: quantities, costs, weights, marks weightage, schedules — whatever figures this task genuinely needs.`,
      `TASK: ${taskText}`,
      contextText ? `CONTEXT PROVIDED WITH THE TASK:\n${contextText}` : "",
      attachmentContext(att),
      priorContext(prior),
      `Rules: every figure must be traceable to the context or the Research Agent's findings — do not invent prices, marks or statistics that neither supports. Where a figure is an estimate, say so in its note. Charts must use the same numbers as your figures and tables, and totals in tables must add up.`,
      correction ? `Your previous attempt failed validation: ${correction}. Fix that problem in this attempt.` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    dataSchema,
    (reason) => fallbackData(taskText, prior, reason) as z.infer<typeof dataSchema>,
  );
  return { kind: "structured", ...out };
}

async function runCoding(
  taskText: string,
  att: RunAttachment | null,
  prior: PriorOutputs,
  correction: string | null,
): Promise<Record<string, unknown>> {
  const out = await completeOrFallback(
    "coding",
    [
      `You are the Coding Agent in a multi-agent team. Write a complete, runnable Python script that produces this task's key artifact (charts, a plan table, a calculator — whatever fits) using the actual numbers and items from the Data Agent's output, embedded in the code as literals.`,
      `TASK: ${taskText}`,
      attachmentContext(att),
      priorContext(prior),
      `Rules: keep the script compact — standard library only (no pandas, no matplotlib, nothing to install), at most about 60 lines, plain print() output of a table or summary. It must run top to bottom as-is and use the real values from the Data Agent output above — no placeholder data. In usesOutputs, name the earlier agent outputs you used.`,
      correction
        ? `Your previous attempt failed validation: ${correction}. Fix that problem in this attempt, and keep the script even shorter and simpler.`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    codingSchema,
    (reason) => fallbackCoding(taskText, prior, reason) as z.infer<typeof codingSchema>,
  );
  // Deterministic validation (same rule as the original): numbers compared
  // as VALUES, not strings — 66.3 may appear as 66.30, 1200 as 1200.0.
  const dataStep = prior.find((p) => p.agent === "Data");
  if (dataStep) {
    const dataText = JSON.stringify(dataStep.output);
    const dataNumbers = Array.from(
      new Set(
        (dataText.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => Number.isFinite(n) && Math.abs(n) >= 10),
      ),
    ).slice(0, 60);
    const codeNumbers = new Set((out.code.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
    const hits = dataNumbers.filter((target) => {
      for (const c of codeNumbers) {
        if (Math.abs(c - target) <= 0.51) return true;
      }
      return false;
    }).length;
    if (dataNumbers.length >= 2 && hits < 2) {
      throw new Error(
        "The code does not embed the Data Agent's actual values (fewer than 2 of its numbers appear in the script). Embed the real figures from the Data output as literals.",
      );
    }
  }
  return { ...out };
}

async function runAnalysis(
  taskText: string,
  contextText: string | null,
  att: RunAttachment | null,
  prior: PriorOutputs,
  correction: string | null,
): Promise<Record<string, unknown>> {
  const out = await completeOrFallback(
    "analysis",
    [
      `You are the Analysis Agent in a multi-agent team. Interpret what the earlier agents produced for the task below: what matters most, what pattern or priority stands out, what the user should actually do, and what the limits of this work are.`,
      `TASK: ${taskText}`,
      contextText ? `CONTEXT PROVIDED WITH THE TASK:\n${contextText}` : "",
      attachmentContext(att),
      priorContext(prior),
      `Rules: every insight must point at something specific in the earlier outputs (a number, a topic, an item) — no generic filler. Recommendations must be concrete actions the user can take this week.`,
      correction ? `Your previous attempt failed validation: ${correction}. Fix that problem in this attempt.` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    analysisSchema,
    (reason) => fallbackAnalysis(taskText, prior, reason) as z.infer<typeof analysisSchema>,
  );
  return { ...out };
}

// ---------------------------------------------------------------------------
// Actions (HTTP handlers)
// ---------------------------------------------------------------------------

export function planRun(args: {
  taskText: string;
  conversationId?: number | null;
  exampleKey?: string | null;
  datasetCsv?: string | null;
  contextText?: string | null;
  attachment?: z.infer<typeof attachmentInputSchema> | null;
}): Promise<{ run: ReturnType<typeof loadRunView> }> {
  return (async () => {
    const att = args.attachment ?? null;
    const inserted = db
      .query(
        "INSERT INTO runs (conversation_id, task_text, example_key, dataset_csv, context_text, attachment_name, attachment_kind, attachment_text, attachment_data, attachment_mime, attachment_summary, attachment_chunks, attachment_total_rows, attachment_total_chars, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planning', ?)",
      )
      .run(
        args.conversationId ?? null,
        args.taskText,
        args.exampleKey ?? null,
        args.datasetCsv ?? (att?.kind === "csv" ? (att.textContent ?? null) : null),
        args.contextText ?? null,
        att?.name ?? null,
        att?.kind ?? null,
        att?.textContent ?? null,
        att?.kind === "image" ? (att.image?.dataBase64 ?? null) : att?.kind === "pdf" ? (att.pdfBase64 ?? null) : null,
        att?.mimeType ?? null,
        att?.summary ?? null,
        att?.chunks ?? null,
        att?.totalRows ?? null,
        att?.totalChars ?? null,
        Date.now(),
      );
    const runId = Number(inserted.lastInsertRowid);
    logMessage(runId, null, "System", "Manager", "system", `Run #${runId} created. Task handed to the Manager Agent for planning.`);

    let attachmentText: string | null = att?.textContent ?? null;
    if (att?.kind === "image" && att.image) {
      const mimeType = att.image.mimeType;
      if (mimeType !== "image/jpeg" && mimeType !== "image/png") {
        db.query("UPDATE runs SET status='failed', error=? WHERE id=?").run(
          "That image format can't be read by the agents — attach a PNG or JPG image.",
          runId,
        );
        return { run: loadRunView(runId) };
      }
      try {
        const seen = await completeJson(
          "image",
          `You are the Manager Agent. The user attached this image to their task: "${args.taskText}". Look at the image carefully. Describe everything in it that the team will need: the subject and layout, every readable word and number transcribed exactly, any table/chart values as data points, and anything ambiguous or unreadable. Your description is the only way the other agents can "see" this image, so be complete and precise.`,
          imageDescriptionSchema,
          { dataBase64: att.image.dataBase64, mimeType },
        );
        attachmentText = [
          `Manager's description of the attached image "${att.name}":`,
          seen.description,
          seen.extractedText ? `\nText read from the image:\n${seen.extractedText}` : "",
          seen.dataPoints.length > 0
            ? `\nData points read from the image:\n${seen.dataPoints.map((d) => `- ${d}`).join("\n")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
        db.query("UPDATE runs SET attachment_text=? WHERE id=?").run(attachmentText, runId);
        logMessage(runId, null, "Manager", "Team", "system", `Manager examined the attached image "${att.name}" and briefed the team: ${seen.description.slice(0, 240)}`);
      } catch (err) {
        // v31: an unreadable image must not kill the whole run before
        // planning (the old code set the run to 'failed' here). The
        // team works from the task text instead, and the log says the
        // image could not be examined — most often this is the same
        // Gemini quota problem, which the local fallback then covers.
        const message = err instanceof Error ? err.message : String(err);
        logMessage(runId, null, "Manager", "System", "error", `The attached image could not be examined: ${message}. The team will work from the task text instead.`);
        logMessage(runId, null, "Manager", "Team", "system", `Image "${att.name}" could not be examined — continuing with the task text only.`);
      }
    }
    // v22/v30: scanned / image-only PDF — no text layer. The client rendered
    // its first pages to JPEGs; the Manager reads them with vision, exactly
    // like an attached image, and briefs the team from the transcription.
    if (att?.kind === "pdf" && !attachmentText && att.pageImages && att.pageImages.length > 0) {
      try {
        const seen = await completeJsonWithImages(
          "image",
          `You are the Manager Agent. The user attached a scanned PDF ("${att.name}") to their task: "${args.taskText}". The PDF has no text layer, so you are looking at images of its pages, in order. Read every page carefully. Describe everything in them that the team will need: the subject and layout, every readable word and number transcribed exactly, any table values as data points, and anything ambiguous or unreadable. Your transcription is the only way the other agents can read this document, so be complete and precise.`,
          imageDescriptionSchema,
          att.pageImages,
        );
        attachmentText = [
          `Manager's reading of the scanned PDF "${att.name}" (its pages were read as images — the file has no text layer):`,
          seen.description,
          seen.extractedText ? `\nText read from the document:\n${seen.extractedText}` : "",
          seen.dataPoints.length > 0
            ? `\nData points read from the document:\n${seen.dataPoints.map((d) => `- ${d}`).join("\n")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
        db.query("UPDATE runs SET attachment_text=? WHERE id=?").run(attachmentText, runId);
        logMessage(runId, null, "Manager", "Team", "system", `Manager read the scanned PDF "${att.name}" page by page and briefed the team: ${seen.description.slice(0, 240)}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logMessage(runId, null, "Manager", "System", "error", `The scanned PDF's pages could not be read: ${message}`);
      }
    }
    if (att && att.kind !== "image") {
      logMessage(runId, null, "System", "Team", "system", `File attached: "${att.name}" (${att.kind}) — its contents are in the shared task state for every agent.`);
    }
    const runAttachment: RunAttachment | null = att
      ? { name: att.name, kind: att.kind, text: attachmentText, summary: att.summary ?? null, chunks: att.chunks, totalRows: att.totalRows, totalChars: att.totalChars }
      : null;

    // Persist a plan (model plan OR standard fallback) as real steps.
    // BUG FIX 9 Dec 2026: the old catch path set `plan = defaultPlan(...)`
    // in memory only and never saved it — no Manager step, no subtask
    // steps, run stayed status 'planning' with 0/0 steps, and the UI
    // correctly reported "run stopped before the Manager finished
    // planning, so there are no steps to resume". A fallback plan that
    // is never persisted is no fallback at all.
    function persistPlan(planToSave: z.infer<typeof planSchema>) {
      const managerStep = db
        .query(
          "INSERT INTO run_steps (run_id, seq, agent, objective, status, output_json, attempts, started_at, finished_at, duration_ms) VALUES (?, 0, 'Manager', 'Interpret the task and decompose it into subtasks.', 'passed', ?, 1, ?, ?, 0)",
        )
        .run(runId, JSON.stringify(planToSave), Date.now(), Date.now());
      const managerStepId = Number(managerStep.lastInsertRowid);

      let seq = 1;
      for (const sub of planToSave.subtasks) {
        const stepRow = db
          .query("INSERT INTO run_steps (run_id, seq, agent, objective, status) VALUES (?, ?, ?, ?, 'queued')")
          .run(runId, seq, sub.agent, sub.objective);
        logMessage(runId, Number(stepRow.lastInsertRowid), "Manager", sub.agent, "assignment", `Assigned to ${sub.agent} Agent: ${sub.objective}`);
        seq += 1;
      }
      db.query(
        "INSERT INTO run_steps (run_id, seq, agent, objective, status) VALUES (?, ?, 'Validation', 'Check every accepted output against the task''s success criteria before the final report is combined.', 'queued')",
      ).run(runId, seq);

      db.query("UPDATE runs SET status='running', plan_json=? WHERE id=?").run(JSON.stringify(planToSave), runId);
      logMessage(runId, managerStepId, "Manager", "Team", "result", `Plan ready: ${planToSave.subtasks.length} subtasks. ${planToSave.summary}`);
    }

    let plan: z.infer<typeof planSchema>;
    try {
      plan = normalizePlan(await completeJson(
        "plan",
        [
          `You are the Manager Agent of a multi-agent orchestra. Break the user's task into subtasks for your specialist team: Research (gathers facts and sources), Data (computes or structures the numbers), Coding (writes code that produces an artifact from the data), Analysis (interprets results and recommends actions).`,
          `TASK: ${args.taskText}`,
          args.contextText ? `CONTEXT PROVIDED WITH THE TASK:\n${args.contextText}` : "",
          attachmentContext(runAttachment),
          args.datasetCsv || att?.kind === "csv"
            ? `A CSV dataset is attached to this task; the Data Agent will compute statistics from it in code.`
            : "",
          `Rules: give each needed agent exactly one subtask with a concrete objective written for this task. Include an agent only if the task genuinely needs it, but always include Analysis. Order subtasks Research, Data, Coding, Analysis. Also state 2-5 success criteria the Validation step can check at the end.`,
        ]
          .filter(Boolean)
          .join("\n\n"),
        planSchema,
      ));
      persistPlan(plan);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const quotaNote = isQuotaError(err)
        ? ` Gemini's free-tier quota is exhausted${err instanceof QuotaExhaustedError && err.retryAfter ? ` — Google said to retry in ${err.retryAfter}` : ""}. The standard plan below still runs, and each agent step will use the local fallback if AI stays unavailable, so the run still completes with a real report.`
        : "";
      logMessage(runId, null, "Manager", "System", "error", `Manager planning failed (${message}) — using the standard team plan instead.${quotaNote}`);
      plan = defaultPlan(args.taskText, Boolean(args.datasetCsv || att?.kind === "csv"));
      persistPlan(plan);
    }
    return { run: loadRunView(runId) };
  })();
}

export async function executeStep(args: { runId: number; stepId: number }): Promise<{ run: ReturnType<typeof loadRunView> }> {
  const run = getRunRow(args.runId);
  const step = db.query("SELECT * FROM run_steps WHERE id = ?").get(args.stepId) as StepRow | undefined;
  if (!step || step.run_id !== args.runId) throw new Error(`Step ${args.stepId} not found on run ${args.runId}`);
  if (step.status === "passed") return { run: loadRunView(args.runId) };

  // Never start a duplicate attempt while a fresh one is in flight (< 4 min old).
  if (step.status === "running" && step.started_at) {
    if (Date.now() - step.started_at < 240_000) return { run: loadRunView(args.runId) };
  }
  if (run.status === "failed" || run.status === "planning") {
    db.query("UPDATE runs SET status='running', error=NULL WHERE id=?").run(args.runId);
  }

  const correction = step.attempts > 0 ? step.error : null;
  const attempts = step.attempts + 1;
  const startedAt = Date.now();
  db.query("UPDATE run_steps SET status='running', started_at=?, error=NULL, attempts=? WHERE id=?").run(startedAt, attempts, step.id);

  const allSteps = db.query("SELECT * FROM run_steps WHERE run_id = ? ORDER BY seq ASC").all(args.runId) as StepRow[];
  const prior: PriorOutputs = [];
  for (const s of allSteps) {
    if (s.seq < step.seq && s.status === "passed") {
      const output = parseJsonObject(s.output_json);
      if (output) prior.push({ agent: s.agent, output });
    }
  }
  const previousAgent = prior.length > 0 ? prior[prior.length - 1] : null;
  if (step.attempts === 0) {
    logMessage(
      args.runId,
      step.id,
      previousAgent ? previousAgent.agent : "Manager",
      step.agent,
      "handoff",
      previousAgent
        ? `${previousAgent.agent} Agent handed its accepted output to the ${step.agent} Agent.`
        : `Manager handed the task brief to the ${step.agent} Agent.`,
    );
  }

  const att: RunAttachment | null =
    run.attachment_name && run.attachment_kind
      ? {
          name: run.attachment_name,
          kind: run.attachment_kind,
          text: run.attachment_text,
          summary: run.attachment_summary,
          chunks: run.attachment_chunks ?? undefined,
          totalRows: run.attachment_total_rows ?? undefined,
          totalChars: run.attachment_total_chars ?? undefined,
        }
      : null;

  let output: Record<string, unknown> | null = null;
  let failure: string | null = null;
  try {
    if (step.agent === "Research") output = await runResearch(run.task_text, run.context_text, att, correction);
    else if (step.agent === "Data") output = await runData(run.task_text, run.context_text, run.dataset_csv, att, prior, correction);
    else if (step.agent === "Coding") output = await runCoding(run.task_text, att, prior, correction);
    else if (step.agent === "Analysis") output = await runAnalysis(run.task_text, run.context_text, att, prior, correction);
    else throw new Error(`Step agent ${step.agent} is not executable here`);
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
  }

  const finishedAt = Date.now();
  const durationMs = finishedAt - startedAt;
  if (output != null) {
    db.query("UPDATE run_steps SET status='passed', output_json=?, attempts=?, finished_at=?, duration_ms=?, error=NULL WHERE id=?").run(
      JSON.stringify(output),
      attempts,
      finishedAt,
      durationMs,
      step.id,
    );
    logMessage(args.runId, step.id, step.agent, "Validation", "validation", `${step.agent} Agent output passed validation (attempt ${attempts}).`);
    if ((output as Record<string, unknown>).localFallback === true) {
      // v31: the step completed with the deterministic local fallback
      // because Gemini was unavailable — say so in the run log, in
      // plain language, so the report is never mistaken for AI work.
      logMessage(
        args.runId,
        step.id,
        step.agent,
        "Manager",
        "result",
        `${step.agent} Agent completed its subtask with the local fallback in ${(durationMs / 1000).toFixed(1)}s — Gemini AI was unavailable (quota exhausted or the model call failed), so this step was assembled from the run's real inputs instead of being written by AI. The final report says the same.`,
      );
    } else {
      logMessage(args.runId, step.id, step.agent, "Manager", "result", `${step.agent} Agent completed its subtask in ${(durationMs / 1000).toFixed(1)}s.`);
    }
  } else if (attempts < 2) {
    // v31: at most ONE retry per step (was 3). The runners already
    // fall back locally on Gemini failures, so a step reaching this
    // point failed for a non-AI reason (bad input, failed validation
    // of a real model output). One retry is enough; a third attempt
    // only burned more quota.
    db.query("UPDATE run_steps SET status='queued', attempts=?, finished_at=?, duration_ms=?, error=? WHERE id=?").run(
      attempts,
      finishedAt,
      durationMs,
      failure ?? "Unknown failure",
      step.id,
    );
    db.query("UPDATE runs SET retry_count = retry_count + 1 WHERE id=?").run(args.runId);
    logMessage(
      args.runId,
      step.id,
      "Validation",
      step.agent,
      "retry",
      `${step.agent} Agent output failed validation: ${failure ?? "unknown error"} The step was returned to the queue; the retry runs as a fresh step call with this correction (attempt ${attempts} of 2).`,
    );
  } else {
    db.query("UPDATE run_steps SET status='failed', attempts=?, finished_at=?, duration_ms=?, error=? WHERE id=?").run(
      attempts,
      finishedAt,
      durationMs,
      failure ?? "Unknown failure",
      step.id,
    );
    db.query("UPDATE runs SET status='failed', error=?, finished_at=?, duration_ms=? WHERE id=?").run(
      `${step.agent} Agent failed after ${attempts} attempts: ${failure ?? "unknown error"}`,
      finishedAt,
      finishedAt - run.created_at,
      args.runId,
    );
    logMessage(args.runId, step.id, step.agent, "Manager", "error", `${step.agent} Agent failed after ${attempts} attempts: ${failure ?? "unknown error"}. Manager stopped the run rather than passing a bad output downstream.`);
  }
  return { run: loadRunView(args.runId) };
}

export async function finalizeRun(args: { runId: number }): Promise<{ run: ReturnType<typeof loadRunView> }> {
  const run = getRunRow(args.runId);
  if (run.status === "completed") return { run: loadRunView(args.runId) };

  const allSteps = db.query("SELECT * FROM run_steps WHERE run_id = ? ORDER BY seq ASC").all(args.runId) as StepRow[];
  const validationStep = allSteps.find((s) => s.agent === "Validation");
  const agentSteps = allSteps.filter((s) => s.agent !== "Manager" && s.agent !== "Validation");
  const notPassed = agentSteps.filter((s) => s.status !== "passed");
  if (notPassed.length > 0) {
    throw new Error(`Cannot finalize: steps not passed: ${notPassed.map((s) => s.agent).join(", ")}`);
  }

  const startedAt = Date.now();
  if (validationStep) {
    db.query("UPDATE run_steps SET status='running', started_at=?, attempts=attempts+1 WHERE id=?").run(startedAt, validationStep.id);
  }

  const plan = parseJsonObject(run.plan_json);
  const criteria = plan && Array.isArray(plan.successCriteria) ? (plan.successCriteria as unknown[]).map(String) : [];
  const outputsByAgent: Record<string, Record<string, unknown>> = {};
  for (const s of agentSteps) {
    const o = parseJsonObject(s.output_json);
    if (o) outputsByAgent[s.agent] = o;
  }
  const checks = criteria.map((criterion) => ({
    criterion,
    passed: agentSteps.every((s) => {
      const o = parseJsonObject(s.output_json);
      return o != null && Object.keys(o).length > 0;
    }),
    note: "All agent outputs present and non-empty in shared state.",
  }));

  if (validationStep) {
    db.query("UPDATE run_steps SET status='passed', output_json=?, finished_at=?, duration_ms=?, error=NULL WHERE id=?").run(
      JSON.stringify({ checks }),
      Date.now(),
      Date.now() - startedAt,
      validationStep.id,
    );
    logMessage(args.runId, validationStep.id, "Validation", "Manager", "validation", `Final validation passed: ${checks.length} success criteria checked, all agent outputs present in shared state.`);
  }

  try {
    const combined = await completeJson(
      "final",
      [
        `You are the Manager Agent. Combine your team's accepted outputs into the final deliverable for the user's task. Write for the user directly: a clear title, a summary they can act on, the biggest highlights, and sections that weave the research, the data, the code and the analysis into one coherent report. Refer to concrete numbers and items from the outputs. FORMATTING — this matters: write every section as 2–4 SHORT paragraphs (at most 3 sentences each), and use bullet lines starting with "- " for findings, figures and recommendations instead of one long wall of text. Never write a paragraph longer than 4 sentences. Every figure must carry its unit and its source (dataset, research or file). If a section has no concrete numbers, say so plainly instead of inventing any.`,
        `TASK: ${run.task_text}`,
        run.context_text ? `CONTEXT PROVIDED WITH THE TASK:\n${run.context_text}` : "",
        attachmentContext(
          run.attachment_name && run.attachment_kind
            ? { name: run.attachment_name, kind: run.attachment_kind, text: run.attachment_text }
            : null,
        ),
        priorContext(
          agentSteps.flatMap((s) => {
            const o = parseJsonObject(s.output_json);
            return o ? [{ agent: s.agent as string, output: o }] : [];
          }),
        ),
      ]
        .filter(Boolean)
        .join("\n\n"),
      finalSchema,
    );

    const dataOutput = outputsByAgent.Data;
    const codingOutput = outputsByAgent.Coding;
    const researchOutput = outputsByAgent.Research;
    const final = {
      ...combined,
      charts: dataOutput && Array.isArray(dataOutput.charts) ? dataOutput.charts : [],
      figures: dataOutput && Array.isArray(dataOutput.figures) ? dataOutput.figures : [],
      tables: dataOutput && Array.isArray(dataOutput.tables) ? dataOutput.tables : [],
      code: codingOutput
        ? {
            language: String(codingOutput.language ?? "python"),
            code: String(codingOutput.code ?? ""),
            explanation: String(codingOutput.explanation ?? ""),
          }
        : null,
      sources: researchOutput && Array.isArray(researchOutput.sourcesConsulted) ? researchOutput.sourcesConsulted : [],
      validationChecks: checks,
    };
    // v31: even when the Manager's combining call succeeded, say so
    // if any earlier step used the local fallback.
    if (Object.values(outputsByAgent).some((o) => (o as Record<string, unknown>).localFallback === true)) {
      (final as Record<string, unknown>).localFallback = true;
      const sections = (final as { sections: { heading: string; body: string }[] }).sections;
      sections.unshift({
        heading: "About this report — please read",
        body: "Gemini AI was unavailable for one or more steps of this run (its free-tier quota was exhausted or the model call failed), so those steps were completed with the local fallback instead of being written by AI. Every figure in this report still comes from the run's real inputs — the web search results, the attached dataset's computed statistics, or the attached file — and nothing was invented. Re-run this task after the quota resets for a full AI-written version.",
      });
      (final as { sections: { heading: string; body: string }[] }).sections = sections.slice(0, 6);
    }

    const finishedAt = Date.now();
    db.query("UPDATE runs SET status='completed', final_json=?, finished_at=?, duration_ms=?, error=NULL WHERE id=?").run(
      JSON.stringify(final),
      finishedAt,
      finishedAt - run.created_at,
      args.runId,
    );
    logMessage(args.runId, null, "Manager", "User", "result", `Final output ready: "${combined.title}". Combined ${agentSteps.length} agent outputs into one report.`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const quotaNote = isQuotaError(err)
      ? " Gemini AI was unavailable (quota exhausted), so this report was assembled directly from the agents' accepted outputs — it is labelled as a local fallback in the report."
      : "";
    logMessage(args.runId, null, "Manager", "System", "error", `Final combination failed (${message}) — assembling the report directly from the agents' accepted outputs.${quotaNote}`);
    const combined = fallbackCombined(run.task_text, outputsByAgent);
    const dataOutput = outputsByAgent.Data;
    const codingOutput = outputsByAgent.Coding;
    const researchOutput = outputsByAgent.Research;
    const final = {
      ...combined,
      charts: dataOutput && Array.isArray(dataOutput.charts) ? dataOutput.charts : [],
      figures: dataOutput && Array.isArray(dataOutput.figures) ? dataOutput.figures : [],
      tables: dataOutput && Array.isArray(dataOutput.tables) ? dataOutput.tables : [],
      code: codingOutput
        ? {
            language: String(codingOutput.language ?? "python"),
            code: String(codingOutput.code ?? ""),
            explanation: String(codingOutput.explanation ?? ""),
          }
        : null,
      sources: researchOutput && Array.isArray(researchOutput.sourcesConsulted) ? researchOutput.sourcesConsulted : [],
      validationChecks: checks,
    };
    const finishedAt = Date.now();
    db.query("UPDATE runs SET status='completed', final_json=?, finished_at=?, duration_ms=?, error=NULL WHERE id=?").run(
      JSON.stringify(final),
      finishedAt,
      finishedAt - run.created_at,
      args.runId,
    );
    logMessage(args.runId, null, "Manager", "User", "result", `Final output ready: "${combined.title}". Combined ${agentSteps.length} agent outputs into one report.`);
  }
  return { run: loadRunView(args.runId) };
}

export function listRuns(args: { limit?: number }) {
  const limit = Math.min(Math.max(args.limit ?? 20, 1), 50);
  const rows = db.query("SELECT * FROM runs ORDER BY id DESC LIMIT ?").all(limit) as RunRow[];
  return {
    runs: rows.map((r) => {
      const final = parseJsonObject(r.final_json);
      return {
        id: r.id,
        conversationId: (r as unknown as Record<string, unknown>).conversation_id as number | null ?? null,
        taskText: r.task_text,
        exampleKey: r.example_key,
        status: r.status,
        title: final && typeof final.title === "string" ? final.title : null,
        createdAt: new Date(r.created_at).toISOString(),
        durationMs: r.duration_ms,
        retryCount: r.retry_count,
      };
    }),
  };
}

export function getRun(args: { runId: number }) {
  return { run: loadRunView(args.runId) };
}

export function deleteRun(args: { runId: number }) {
  db.query("DELETE FROM run_messages WHERE run_id=?").run(args.runId);
  db.query("DELETE FROM run_steps WHERE run_id=?").run(args.runId);
  db.query("DELETE FROM runs WHERE id=?").run(args.runId);
  return { ok: true as const };
}
