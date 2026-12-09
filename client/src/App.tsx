import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fileToBase64 } from "./attachments";
import {
AlertTriangle,
Check,
ChevronDown,
Clock,
Copy,
Download,
ExternalLink,
Loader2,
LogOut,
Menu,
Mic,
MicOff,
Play,
Plus,
RotateCcw,
Search,
Square,
Volume2,
VolumeX,
X,
} from "lucide-react";
import { PdfViewer } from "./PdfViewer";
import {
Bar,
BarChart,
CartesianGrid,
ResponsiveContainer,
Tooltip,
XAxis,
YAxis,
} from "recharts";
import { api, type RunView, type RunSummary, type VoiceReply } from "./api";
import { EXAMPLES, type Example, type ExampleIcon } from "./examples";
import {
  readAttachmentFile,
  type AttachmentKind,
  type AttachmentPayload,
} from "./attachments";
import {
  createRecognizer,
  isSpeakingNow,
  speakText,
  stopSpeaking,
  subscribeSpeaking,
  voiceRecognitionSupported,
  voiceSynthesisSupported,
  type Recognizer,
} from "./voice";

// Standalone: field names the server expects (plain name attributes).
const FIELDS = {
  planRun: {
    taskText: { name: "taskText" },
    contextText: { name: "contextText" },
    attachment: { textContent: { name: "attachmentText" } },
  },
  updateAccountName: { name: { name: "name" } },
  verifyOtp: { name: { name: "name" }, code: { name: "code" } },
  requestOtp: { identifier: { name: "identifier" } },
} as const;
const SafeAreaTopScrim = (_props: { backgroundColor?: string }) => null;

type StepView = RunView["steps"][number];

// ---------------------------------------------------------------------------
// Small helpers for reading loosely-typed agent outputs
// ---------------------------------------------------------------------------

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function str(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}
function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

type ChartSpec = {
  title: string;
  unit: string;
  data: { label: string; value: number }[];
};
function toChart(v: unknown): ChartSpec | null {
  const c = rec(v);
  const data = arr(c.data)
    .map((d) => ({ label: str(rec(d).label), value: num(rec(d).value) }))
    .filter((d) => d.label.length > 0);
  if (!str(c.title) || data.length === 0) return null;
  return { title: str(c.title), unit: str(c.unit), data };
}

function formatDuration(ms: number | null): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s % 60)}s`;
}
function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString([], {
    day: "numeric",
    month: "short",
  });
}

// ---------------------------------------------------------------------------
// Abstract marks — clean, minimal geometric glyphs instead of pictorial
// icons. Each agent, use case and file kind gets a simple shape built from
// circles, lines and squares in a single accent color; nothing literal.
// ---------------------------------------------------------------------------

type MarkKind =
  | "orbit"
  | "rings"
  | "bars"
  | "diamond"
  | "rise"
  | "seal"
  | "grid"
  | "triangle"
  | "arcs"
  | "square-dot"
  | "split"
  | "frame"
  | "gridtable"
  | "lines"
  | "target"
  | "shield"
  | "lock"
  | "info"
  | "mail"
  | "help"
  | "doc";

function AbstractMark({
  kind,
  size = 18,
  color,
  strokeWidth = 1.6,
}: {
  kind: MarkKind;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const ink = color ?? "currentColor";
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: ink,
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  const dot = (cx: number, cy: number, r = 1.7) => (
    <circle cx={cx} cy={cy} r={r} fill={ink} stroke="none" />
  );
  switch (kind) {
    case "orbit":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          {dot(12, 12, 2.1)}
          {dot(18.1, 6.9, 1.5)}
          {dot(5.6, 16.6, 1.5)}
        </svg>
      );
    case "rings":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9.5" />
          <circle cx="12" cy="12" r="5" />
          {dot(12, 12, 1.6)}
        </svg>
      );
    case "bars":
      return (
        <svg {...common}>
          <path d="M6 13.5V19" />
          <path d="M12 7.5V19" />
          <path d="M18 10.5V19" />
          <path d="M4 19h16" />
        </svg>
      );
    case "diamond":
      return (
        <svg {...common}>
          <path d="M12 4l7.5 8L12 20l-7.5-8z" />
          {dot(12, 12, 1.6)}
        </svg>
      );
    case "rise":
      return (
        <svg {...common}>
          <path d="M4 18l5.5-5.5 4 2.5L20 6" />
          {dot(20, 6, 1.7)}
        </svg>
      );
    case "seal":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M8.6 12.4l2.4 2.4 4.4-5.2" />
        </svg>
      );
    case "grid":
      return (
        <svg {...common}>
          {dot(7, 8, 1.6)}
          {dot(12, 8, 1.6)}
          {dot(17, 8, 1.6)}
          {dot(7, 16, 1.6)}
          {dot(12, 16, 1.6)}
          {dot(17, 16, 1.6)}
        </svg>
      );
    case "triangle":
      return (
        <svg {...common}>
          <path d="M12 5l8 14H4z" />
          {dot(12, 15.5, 1.5)}
        </svg>
      );
    case "arcs":
      return (
        <svg {...common}>
          {dot(5.5, 12, 1.8)}
          <path d="M10 8.8a4.6 4.6 0 0 1 0 6.4" />
          <path d="M13.2 6a9 9 0 0 1 0 12" />
          <path d="M16.4 3.4a13.4 13.4 0 0 1 0 17.2" />
        </svg>
      );
    case "square-dot":
      return (
        <svg {...common}>
          <rect x="4" y="6.5" width="16" height="11" rx="2" />
          {dot(16.3, 12, 1.6)}
        </svg>
      );
    case "split":
      return (
        <svg {...common}>
          <rect x="5" y="4.5" width="14" height="15" rx="1.5" />
          <path d="M12 4.5v15" />
        </svg>
      );
    case "frame":
      return (
        <svg {...common}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          {dot(12, 12, 2)}
        </svg>
      );
    case "gridtable":
      return (
        <svg {...common}>
          <rect x="4" y="5" width="16" height="14" rx="1.5" />
          <path d="M4 11.5h16" />
          <path d="M12 5v14" />
        </svg>
      );
    case "lines":
      return (
        <svg {...common}>
          <path d="M5 8h14" />
          <path d="M5 12h10" />
          <path d="M5 16h12" />
        </svg>
      );
    case "target":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          {dot(12, 12, 2.1)}
        </svg>
      );
    case "shield":
      return (
        <svg {...common}>
          <path d="M12 4l7 2.8v5.4c0 4.4-2.9 6.7-7 7.8-4.1-1.1-7-3.4-7-7.8V6.8z" />
          <path d="M9.2 12l2 2 3.6-4" />
        </svg>
      );
    case "lock":
      return (
        <svg {...common}>
          <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
          <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
          {dot(12, 15.2, 1.6)}
        </svg>
      );
    case "info":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 11v5" />
          {dot(12, 7.8, 1.6)}
        </svg>
      );
    case "mail":
      return (
        <svg {...common}>
          <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
          <path d="M4 7.5l8 6 8-6" />
        </svg>
      );
    case "help":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M9.6 9.4A2.6 2.6 0 1 1 12 12.7c-.8.3-1.1.8-1.1 1.7" />
          {dot(12, 16.9, 1.5)}
        </svg>
      );
    case "doc":
      return (
        <svg {...common}>
          <path d="M7 3.5h6.5L18.5 8v12.5h-11.5z" />
          <path d="M13.5 3.5V8H18.5" />
          <path d="M9.8 12.5h4.4" />
          <path d="M9.8 16h4.4" />
        </svg>
      );
  }
}

// ---------------------------------------------------------------------------
// Agent identity
// ---------------------------------------------------------------------------

const AGENT_META: Record<
  string,
  { mark: MarkKind; color: string; role: string }
> = {
  Manager: { mark: "orbit", color: "var(--accent)", role: "Plans, assigns, combines" },
  Research: { mark: "rings", color: "var(--accent-2)", role: "Facts & sources" },
  Data: { mark: "bars", color: "var(--data)", role: "Numbers & structure" },
  Coding: { mark: "diamond", color: "color-mix(in srgb, var(--accent) 50%, var(--accent-2))", role: "Code & artifacts" },
  Analysis: { mark: "rise", color: "color-mix(in srgb, var(--accent-2) 55%, var(--text))", role: "Insights & actions" },
  Validation: { mark: "seal", color: "var(--pass)", role: "Checks every output" },
};

function agentColor(agent: string): string {
  return AGENT_META[agent]?.color ?? "var(--dim)";
}

const EXAMPLE_MARKS: Record<ExampleIcon, MarkKind> = {
  chart: "bars",
  cart: "grid",
  plane: "triangle",
  megaphone: "arcs",
  wallet: "square-dot",
  book: "split",
  store: "target",
  receipt: "lines",
  pulse: "rise",
};

function AttachmentKindIcon({ kind, size = 15 }: { kind: string; size?: number }) {
  const mark: MarkKind = kind === "image" ? "frame" : kind === "csv" ? "gridtable" : "lines";
  return <AbstractMark kind={mark} size={size} color="var(--data)" />;
}

function StatusDot({ status }: { status: string }) {
  if (status === "passed")
    return <Check size={13} style={{ color: "var(--pass)" }} aria-label="passed" />;
  if (status === "failed")
    return <X size={13} style={{ color: "var(--fail)" }} aria-label="failed" />;
  if (status === "running")
    return (
      <Loader2
        size={13}
        className="node-running"
        style={{ color: "var(--accent)" }}
        aria-label="running"
      />
    );
  return (
    <span
      className="inline-block h-[7px] w-[7px] rounded-full"
      style={{ background: "var(--dim)" }}
      aria-label={status}
    />
  );
}

function statusLabel(status: string): string {
  switch (status) {
    case "passed":
      return "passed";
    case "running":
      return "working";
    case "failed":
      return "failed";
    case "skipped":
      return "skipped";
    default:
      return "queued";
  }
}

// The theme key App currently has applied. Chart components read it to
// get real color values for the active theme (see ChartCard); App updates
// it on every render, before its children render.
let activeThemeKey: ThemeKey = "amber";

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

function ChartCard({ chart, height = 210 }: { chart: ChartSpec; height?: number }) {
  const isPass = chart.title.toLowerCase().includes("pass");
  const color = isPass ? "var(--accent-2)" : "var(--accent)";
  // Recharts paints SVG attributes, which cannot read CSS variables, so
  // grid, ticks and tooltip use the active theme's real token values.
  const chartTokens = THEMES[activeThemeKey].tokens;
  const chartGrid = chartTokens["--border"] ?? "#7a5a1a";
  const chartTick = chartTokens["--dim"] ?? "#e8cfa0";
  const chartBg = chartTokens["--surface"] ?? "#1e1404";
  const chartText = chartTokens["--text"] ?? "#fff7e6";
  const chartCursor = `${chartTokens["--accent"] ?? "#2fe07a"}14`;
  return (
    <div className="lift-3d rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-4 shadow-[var(--shadow-panel)]">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-bold tracking-tight">{chart.title}</h4>
        {chart.unit && (
          <span className="font-telemetry text-[11px] text-[var(--dim)]">{chart.unit}</span>
        )}
      </div>
      <div style={{ height }} role="img" aria-label={`Chart: ${chart.title}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chart.data} margin={{ top: 10, right: 6, left: -14, bottom: 0 }}>
            <CartesianGrid stroke={chartGrid} vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: chartTick, fontSize: 11 }}
              interval={0}
              angle={-24}
              textAnchor="end"
              height={54}
              axisLine={{ stroke: chartGrid }}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: chartTick, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              contentStyle={{
                background: chartBg,
                border: `1px solid ${chartGrid}`,
                borderRadius: 10,
                color: chartText,
                fontSize: 12,
              }}
              cursor={{ fill: chartCursor }}
            />
            <Bar dataKey="value" fill={color} radius={[5, 5, 0, 0]} maxBarSize={44} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Per-agent output rendering
// ---------------------------------------------------------------------------

function DataTable({ table }: { table: unknown }) {
  const t = rec(table);
  const columns = arr(t.columns).map(str);
  const rows = arr(t.rows).map((r) => arr(r).map(str));
  if (columns.length === 0 || rows.length === 0) return null;
  return (
    <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)]">
      <p className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-[13px] font-semibold">
        <AbstractMark kind="gridtable" size={14} color="var(--data)" /> {str(t.title)}
      </p>
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="border-b border-[var(--border)]">
            {columns.map((c) => (
              <th key={c} className="px-3.5 py-2 font-telemetry text-[11px] font-medium tracking-wide text-[var(--dim)]">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-[var(--border)] transition-colors last:border-0 hover:bg-[var(--surface-2)]">
              {row.map((cell, j) => (
                <td key={j} className="px-3.5 py-2">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FiguresGrid({ figures }: { figures: unknown }) {
  const items = arr(figures).map(rec);
  if (items.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {items.map((f, i) => (
        <div
          key={i}
          className="lift-3d rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-3 shadow-[var(--shadow-panel)]"
        >
          <p className="font-telemetry text-[11px] tracking-wide text-[var(--dim)]">
            {str(f.label)}
          </p>
          <p className="mt-1 text-base font-extrabold leading-snug tracking-tight">{str(f.value)}</p>
          {str(f.note) && (
            <p className="mt-0.5 text-[11px] leading-snug text-[var(--dim)]">{str(f.note)}</p>
          )}
        </div>
      ))}
    </div>
  );
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)]">
      <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5">
        <span className="font-telemetry text-[11px] text-[var(--dim)]">{language}</span>
        <button
          type="button"
          aria-label="Copy code"
          className="flex items-center gap-1 px-2 text-[12px] text-[var(--dim)] hover:text-[var(--text)]"
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            });
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="max-h-[380px] overflow-auto bg-[var(--code-bg)] p-4 font-telemetry text-[12px] leading-relaxed text-[var(--code-text)]">
        {code}
      </pre>
    </div>
  );
}

function BulletList({ items, icon }: { items: unknown; icon?: ReactNode }) {
  const list = arr(items).map(str).filter(Boolean);
  if (list.length === 0) return null;
  return (
    <ul className="space-y-1.5">
      {list.map((item, i) => (
        <li key={i} className="flex gap-2.5 text-sm leading-relaxed">
          <span className="shrink-0">
            {icon ?? (
              <span
                className="mt-[8px] block h-1.5 w-1.5 rounded-full"
                style={{ background: "var(--accent)" }}
              />
            )}
          </span>
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function StepOutput({ step }: { step: StepView }) {
  const out = step.output;
  if (!out) {
    if (step.error) {
      if (step.status === "failed") {
        return (
          <p className="flex gap-2 text-sm" style={{ color: "var(--fail)" }}>
            <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {step.error}
          </p>
        );
      }
      // A queued step carrying an error is waiting for its validation retry.
      return (
        <p className="flex gap-2 text-sm" style={{ color: "var(--accent)" }}>
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span>
            The last attempt failed validation: {step.error} Resume the run to
            retry this step with that correction.
          </span>
        </p>
      );
    }
    return <p className="text-sm text-[var(--dim)]">No output yet.</p>;
  }

  if (step.agent === "Manager") {
    const subtasks = arr(out.subtasks).map(rec);
    return (
      <div className="space-y-3">
        <p className="text-sm leading-relaxed">{str(out.summary)}</p>
        <div className="space-y-1.5">
          {subtasks.map((s, i) => (
            <p key={i} className="flex gap-2 text-sm">
              <span
                className="font-telemetry text-[11px] font-semibold"
                style={{ color: agentColor(str(s.agent)) }}
              >
                {str(s.agent).toUpperCase()}
              </span>
              <span className="text-[var(--dim)]">{str(s.objective)}</span>
            </p>
          ))}
        </div>
        <div>
          <p className="mb-1.5 font-telemetry text-[11px] tracking-wide text-[var(--dim)]">
            SUCCESS CRITERIA FOR VALIDATION
          </p>
          <BulletList items={out.successCriteria} />
        </div>
      </div>
    );
  }

  if (step.agent === "Research") {
    const findings = arr(out.findings).map(rec);
    const sources = arr(out.sourcesConsulted).map(rec);
    return (
      <div className="space-y-3">
        {findings.map((f, i) => (
          <div key={i}>
            <p className="text-sm font-semibold">{str(f.title)}</p>
            <p className="text-sm leading-relaxed text-[var(--dim)]">{str(f.detail)}</p>
            {str(f.sourceUrl) && (
              <a
                href={str(f.sourceUrl)}
                target="_blank"
                rel="noreferrer"
                className="mt-0.5 inline-flex items-center gap-1 text-[12px] underline decoration-dotted underline-offset-2"
                style={{ color: "var(--data)" }}
              >
                {str(f.sourceTitle) || str(f.sourceUrl)} <ExternalLink size={11} />
              </a>
            )}
          </div>
        ))}
        <div>
          <p className="mb-1.5 font-telemetry text-[11px] tracking-wide text-[var(--dim)]">KEY POINTS</p>
          <BulletList items={out.keyPoints} />
        </div>
        {sources.length > 0 && (
          <p className="font-telemetry text-[11px] text-[var(--dim)]">
            Searched the web — {sources.length} source{sources.length === 1 ? "" : "s"} consulted.
          </p>
        )}
      </div>
    );
  }

  if (step.agent === "Data") {
    const charts = arr(out.charts).map(toChart).filter((c): c is ChartSpec => c != null);
    return (
      <div className="space-y-3">
        <FiguresGrid figures={out.figures} />
        {arr(out.tables).map((t, i) => (
          <DataTable key={i} table={t} />
        ))}
        {charts.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            {charts.map((c) => (
              <ChartCard key={c.title} chart={c} height={180} />
            ))}
          </div>
        )}
        <BulletList items={out.notes} />
      </div>
    );
  }

  if (step.agent === "Coding") {
    return (
      <div className="space-y-3">
        <p className="text-sm leading-relaxed">{str(out.explanation)}</p>
        <CodeBlock code={str(out.code)} language={str(out.language) || "python"} />
        <p className="font-telemetry text-[11px] text-[var(--dim)]">
          BUILT FROM: {arr(out.usesOutputs).map(str).join(" · ")}
        </p>
      </div>
    );
  }

  if (step.agent === "Analysis") {
    const insights = arr(out.insights).map(rec);
    return (
      <div className="space-y-3">
        <p className="text-[15px] font-semibold leading-snug">{str(out.headline)}</p>
        {insights.map((ins, i) => (
          <div key={i}>
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              <AbstractMark kind="diamond" size={13} color={agentColor("Analysis")} /> {str(ins.title)}
            </p>
            <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">{str(ins.detail)}</p>
          </div>
        ))}
        <div>
          <p className="mb-1.5 font-telemetry text-[11px] tracking-wide text-[var(--dim)]">RECOMMENDED ACTIONS</p>
          <BulletList items={out.recommendations} />
        </div>
        {arr(out.limitations).length > 0 && (
          <div>
            <p className="mb-1.5 font-telemetry text-[11px] tracking-wide text-[var(--dim)]">LIMITS OF THIS WORK</p>
            <BulletList items={out.limitations} />
          </div>
        )}
      </div>
    );
  }

  if (step.agent === "Validation") {
    const checks = arr(out.checks).map(rec);
    return (
      <div className="space-y-2">
        {checks.map((c, i) => (
          <div key={i} className="flex gap-2 text-sm">
            {c.passed ? (
              <Check size={15} className="mt-0.5 shrink-0" style={{ color: "var(--pass)" }} />
            ) : (
              <X size={15} className="mt-0.5 shrink-0" style={{ color: "var(--fail)" }} />
            )}
            <span>
              {str(c.criterion)}
              <span className="block text-[12px] text-[var(--dim)]">{str(c.note)}</span>
            </span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <pre className="overflow-auto font-telemetry text-[12px] text-[var(--dim)]">
      {JSON.stringify(out, null, 2)}
    </pre>
  );
}

// ---------------------------------------------------------------------------
// Pipeline rail, step cards, log, final output
// ---------------------------------------------------------------------------

function PipelineRail({ run }: { run: RunView }) {
  const finalStatus =
    run.status === "completed"
      ? "passed"
      : run.status === "failed"
        ? "failed"
        : "queued";
  const nodes = [
    ...run.steps.map((s) => ({
      key: `step-${s.id}`,
      agent: s.agent,
      status: s.status,
    })),
    { key: "final", agent: "Final Output", status: finalStatus },
  ];
  return (
    <div className="stage">
      <div
        className="bg-blueprint relative overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-5 shadow-[var(--shadow-panel)]"
        aria-label="Orchestration pipeline"
      >
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-px"
          style={{ background: "linear-gradient(90deg, transparent, rgb(from var(--accent-2) r g b / 0.55), transparent)" }}
          aria-hidden="true"
        />
        <p className="font-telemetry mb-4 flex items-center justify-between text-[10px] font-semibold tracking-widest text-[var(--dim)]">
          <span>LIVE PIPELINE — SHARED STATE BUS</span>
          <span style={{ color: "var(--accent-2)" }}>
            {run.steps.filter((s) => s.status === "passed").length}/{run.steps.length} STEPS PASSED
          </span>
        </p>
        <div className="preserve-3d flex flex-wrap items-start gap-y-4" style={{ transform: "rotateX(8deg)" }}>
          {nodes.map((node, i) => {
            const meta = AGENT_META[node.agent];
            const mark: MarkKind = meta?.mark ?? "target";
            const color = meta?.color ?? "var(--accent)";
            const active = node.status === "running";
            const done = node.status === "passed";
            return (
              <div key={node.key} className="flex items-start">
                {i > 0 && (
                  <span className="mx-1.5 mt-6 flex w-5 shrink-0 flex-col items-center gap-1 sm:w-8" aria-hidden="true">
                    <span className={`block h-[3px] w-full rounded-full ${done || active ? "beam" : ""}`} style={done || active ? undefined : { background: "var(--border)" }} />
                    <span className="block h-[5px] w-full rounded-full bg-black/50 blur-[3px]" />
                  </span>
                )}
                <div className="flex w-[74px] flex-col items-center gap-2 text-center">
                  <span className="relative block">
                    <span
                      className={`flex h-12 w-12 items-center justify-center rounded-2xl border ${active ? "node-live" : ""}`}
                      style={{
                        borderColor: done || active ? `rgb(from ${color} r g b / 0.53)` : "var(--border)",
                        background: `linear-gradient(160deg, rgb(from ${color} r g b / 0.19), rgb(from ${color} r g b / 0.05) 55%, rgb(from var(--bg) r g b / 0.5))`,
                        boxShadow: "var(--shadow-node)",
                        transform: active ? "translateZ(30px)" : "translateZ(16px)",
                      }}
                    >
                      <AbstractMark kind={mark} size={22} color={done || active ? color : "var(--dim)"} />
                    </span>
                    <span className="mx-auto mt-1.5 block h-[6px] w-9 rounded-full bg-black/60 blur-[4px]" aria-hidden="true" />
                  </span>
                  <span className="leading-tight">
                    <span className="block text-[12px] font-bold">{node.agent}</span>
                    <span className="font-telemetry block text-[9px] tracking-widest" style={{ color: done ? "var(--pass)" : active ? "var(--accent-2)" : "var(--dim)" }}>
                      {node.agent === "Final Output"
                        ? run.status === "completed"
                          ? "READY"
                          : run.status === "failed"
                            ? "STOPPED"
                            : "WAITING"
                        : statusLabel(node.status).toUpperCase()}
                    </span>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function StepCard({
  step,
  defaultOpen,
  live,
}: {
  step: StepView;
  defaultOpen: boolean;
  live: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    if (step.status === "running") setOpen(true);
  }, [step.status]);
  const meta = AGENT_META[step.agent];
  const mark: MarkKind = meta?.mark ?? "lines";
  const color = meta?.color ?? "var(--dim)";
  return (
    <section className="lift-3d relative overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-panel)]">
      <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: `linear-gradient(180deg, ${color}, transparent 85%)` }} aria-hidden="true" />
      <button
        type="button"
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--surface-2)]"
        aria-expanded={open}
        aria-label={`${step.agent} agent step, ${statusLabel(step.status)}. ${open ? "Collapse" : "Expand"}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border"
          style={{
            borderColor: `rgb(from ${color} r g b / 0.4)`,
            background: `linear-gradient(155deg, rgb(from ${color} r g b / 0.18), rgb(from ${color} r g b / 0.04) 60%, rgb(from var(--bg) r g b / 0.45))`,
            boxShadow: "var(--shadow-node)",
          }}
        >
          <AbstractMark kind={mark} size={20} color={color} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="text-[15px] font-bold">{step.agent} Agent</span>
            <StatusDot status={step.status} />
            <span className="font-telemetry text-[10px] tracking-wide text-[var(--dim)]">
              {statusLabel(step.status).toUpperCase()}
              {step.attempts > 1 ? ` · ATTEMPT ${step.attempts}` : ""}
              {step.durationMs != null && step.status === "passed"
                ? ` · ${formatDuration(step.durationMs)}`
                : ""}
            </span>
          </span>
          <span className="block truncate text-[13px] text-[var(--dim)]">{step.objective}</span>
        </span>
        <ChevronDown
          size={17}
          className={`shrink-0 text-[var(--dim)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="border-t border-[var(--border)] px-4 py-4">
          {step.status === "running" && live ? (
            <p className="flex items-center gap-2 text-sm text-[var(--dim)]">
              <Loader2 size={15} className="node-running" style={{ color }} />
              Working on its subtask, reading the shared state from the earlier agents…
            </p>
          ) : step.status === "running" ? (
            <p className="flex items-center gap-2 text-sm text-[var(--dim)]">
              <AlertTriangle size={15} className="shrink-0" style={{ color: "var(--accent)" }} />
              This step was interrupted before it finished — resume the run to redo it.
            </p>
          ) : (
            <StepOutput step={step} />
          )}
        </div>
      )}
    </section>
  );
}

function LogPanel({ run }: { run: RunView }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [run.messages.length]);
  const kindColor: Record<string, string> = {
    error: "var(--fail)",
    retry: "var(--accent)",
    validation: "var(--pass)",
    handoff: "var(--accent-2)",
    assignment: "var(--accent)",
    result: "var(--text)",
    system: "var(--dim)",
  };
  return (
    <section className="lift-3d overflow-hidden rounded-[var(--radius)] border border-[var(--border)] shadow-[var(--shadow-panel)]" style={{ background: "var(--code-bg)" }}>
      <header className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface-2)] px-4 py-3">
        <h3 className="font-telemetry flex items-center gap-2 text-[12px] font-semibold tracking-widest text-[var(--dim)]">
          <span className="flex gap-1" aria-hidden="true">
            <span className="h-2 w-2 rounded-full" style={{ background: "var(--fail)" }} />
            <span className="h-2 w-2 rounded-full" style={{ background: "var(--accent)" }} />
            <span className="h-2 w-2 rounded-full" style={{ background: "var(--pass)" }} />
          </span>
          AGENT ACTIVITY LOG
        </h3>
        <span className="font-telemetry text-[11px] text-[var(--dim)]">
          {run.messages.length} messages
        </span>
      </header>
      <div ref={scrollRef} className="max-h-[430px] overflow-y-auto px-4 py-2">
        {run.messages.map((m) => (
          <div key={m.id} className="flex gap-2 border-b border-[var(--border)] py-2 last:border-0">
            <span className="font-telemetry shrink-0 text-[11px] leading-relaxed text-[var(--dim)]">
              {formatTime(m.createdAt)}
            </span>
            <div className="min-w-0">
              <p className="font-telemetry text-[11px] leading-relaxed">
                <span style={{ color: agentColor(m.sender) }}>{m.sender.toUpperCase()}</span>
                <span className="text-[var(--dim)]"> → </span>
                <span style={{ color: agentColor(m.receiver) }}>{m.receiver.toUpperCase()}</span>
                <span
                  className="ml-2 rounded-sm px-1 py-px text-[10px]"
                  style={{
                    color: kindColor[m.kind] ?? "var(--dim)",
                    border: `1px solid rgb(from ${kindColor[m.kind] ?? "var(--dim)"} r g b / 0.33)`,
                  }}
                >
                  {m.kind}
                </span>
              </p>
              <p className="mt-0.5 text-[13px] leading-relaxed">{m.body}</p>
            </div>
          </div>
        ))}
        {run.messages.length === 0 && (
          <p className="py-3 text-sm text-[var(--dim)]">No messages yet.</p>
        )}
      </div>
    </section>
  );
}

function buildReportMarkdown(run: RunView): string {
  const f = run.final ?? {};
  const lines: string[] = [];
  lines.push(`# ${str(f.title) || "Orchestra report"}`);
  lines.push("");
  lines.push(`Task: ${run.taskText}`);
  if (run.attachment) {
    lines.push(`Attached file: ${run.attachment.name} (${run.attachment.kind})`);
  }
  lines.push("");
  lines.push(str(f.summary));
  lines.push("");
  const highlights = arr(f.highlights).map(str).filter(Boolean);
  if (highlights.length > 0) {
    lines.push("## Highlights");
    for (const h of highlights) lines.push(`- ${h}`);
    lines.push("");
  }
  for (const s of arr(f.sections).map(rec)) {
    lines.push(`## ${str(s.heading)}`);
    lines.push("");
    lines.push(str(s.body));
    lines.push("");
  }
  const figures = arr(f.figures).map(rec);
  if (figures.length > 0) {
    lines.push("## Key figures");
    for (const fig of figures) {
      lines.push(`- **${str(fig.label)}:** ${str(fig.value)}${str(fig.note) ? ` — ${str(fig.note)}` : ""}`);
    }
    lines.push("");
  }
  for (const t of arr(f.tables).map(rec)) {
    const cols = arr(t.columns).map(str);
    const rows = arr(t.rows).map((r) => arr(r).map(str));
    if (cols.length === 0) continue;
    lines.push(`## ${str(t.title)}`);
    lines.push(`| ${cols.join(" | ")} |`);
    lines.push(`| ${cols.map(() => "---").join(" | ")} |`);
    for (const row of rows) lines.push(`| ${row.join(" | ")} |`);
    lines.push("");
  }
  const code = rec(f.code);
  if (str(code.code)) {
    lines.push(`## Code (${str(code.language) || "python"})`);
    lines.push("");
    lines.push(str(code.explanation));
    lines.push("");
    lines.push("```" + (str(code.language) || "python"));
    lines.push(str(code.code));
    lines.push("```");
    lines.push("");
  }
  const sources = arr(f.sources).map(rec);
  if (sources.length > 0) {
    lines.push("## Sources");
    for (const s of sources) lines.push(`- [${str(s.title)}](${str(s.url)})`);
    lines.push("");
  }
  lines.push(
    `---\nProduced by the Multi-Agent Orchestra · Run #${run.id} · ${run.steps.filter((s) => s.status === "passed").length} steps passed · ${run.messages.length} agent messages · ${run.retryCount} retries · total time ${formatDuration(run.durationMs)}`,
  );
  return lines.join("\n");
}

function FinalPanel({ run }: { run: RunView }) {
  const f = run.final ?? {};
  const [copied, setCopied] = useState(false);
  const [speakingNowState, setSpeakingNowState] = useState(isSpeakingNow());
  useEffect(() => subscribeSpeaking(setSpeakingNowState), []);
  const charts = arr(f.charts).map(toChart).filter((c): c is ChartSpec => c != null);
  const code = rec(f.code);
  const sources = arr(f.sources).map(rec);
  const checks = arr(f.validationChecks).map(rec);

  function download() {
    const blob = new Blob([buildReportMarkdown(run)], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `orchestra-report-run-${run.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="hud-frame rise-in relative overflow-hidden rounded-[var(--radius)] border bg-[var(--surface)] shadow-[var(--shadow-pop)]" style={{ borderColor: "var(--accent)" }}>
      <div className="relative h-28 overflow-hidden sm:h-36" aria-hidden="true">
        <HeroArt3D className="hero-img-crisp hero-art-3d h-full w-full" />
        <div className="absolute inset-0" style={{ background: "linear-gradient(180deg, rgb(from var(--bg) r g b / 0.12), var(--surface) 96%)" }} />
        <p className="font-telemetry absolute bottom-2 left-5 text-[10px] font-semibold tracking-[0.3em]" style={{ color: "var(--accent-2)" }}>
          ORCHESTRA OUTPUT // DECK 01
        </p>
      </div>
      <div className="p-5 pt-3 sm:p-7 sm:pt-4">
      <p className="font-telemetry text-[11px] font-semibold tracking-widest" style={{ color: "var(--accent)" }}>
        FINAL OUTPUT · COMBINED BY THE MANAGER
      </p>
      <h2 className="mt-2.5 text-3xl font-extrabold leading-tight tracking-tight">{str(f.title)}</h2>
      <p className="mt-2.5 max-w-3xl text-base leading-relaxed">{str(f.summary)}</p>

      {arr(f.highlights).length > 0 && (
        <div className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-4">
          <BulletList items={f.highlights} />
        </div>
      )}

      {charts.length > 0 && (
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {charts.map((c) => (
            <ChartCard key={c.title} chart={c} />
          ))}
        </div>
      )}

      <div className="mt-4">
        <FiguresGrid figures={f.figures} />
      </div>

      <div className="mt-4 space-y-3">
        {arr(f.tables).map((t, i) => (
          <DataTable key={i} table={t} />
        ))}
      </div>

      <div className="mt-5 space-y-4">
        {arr(f.sections).map((s, i) => {
          const section = rec(s);
          return (
            <div key={i}>
              <h3 className="text-lg font-bold tracking-tight">{str(section.heading)}</h3>
              <p className="mt-1.5 max-w-3xl whitespace-pre-line text-[15px] leading-relaxed text-[var(--dim)]">
                {str(section.body)}
              </p>
            </div>
          );
        })}
      </div>

      {str(code.code) && (
        <div className="mt-5">
          <h3 className="mb-2 text-lg font-bold tracking-tight">Generated code</h3>
          <p className="mb-2 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{str(code.explanation)}</p>
          <CodeBlock code={str(code.code)} language={str(code.language) || "python"} />
        </div>
      )}

      {sources.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-1.5 font-telemetry text-[11px] font-semibold tracking-widest text-[var(--dim)]">
            SOURCES THE RESEARCH AGENT USED
          </h3>
          <ul className="space-y-1">
            {sources.map((s, i) => (
              <li key={i}>
                <a
                  href={str(s.url)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-sm underline decoration-dotted underline-offset-2"
                  style={{ color: "var(--data)" }}
                >
                  {str(s.title)} <ExternalLink size={12} />
                </a>
                {str(s.source) && (
                  <span className="ml-2 font-telemetry text-[11px] text-[var(--dim)]">{str(s.source)}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {checks.length > 0 && (
        <p className="mt-4 flex items-center gap-2 text-[13px] text-[var(--dim)]">
          <AbstractMark kind="seal" size={15} color="var(--pass)" />
          Validation checked {checks.length} success criteria — all outputs present in shared state.
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4">
        <button
          type="button"
          onClick={download}
          className="btn-3d flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold"
          style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
        >
          <Download size={15} /> Download report (.md)
        </button>
        <button
          type="button"
          aria-label="Copy report as markdown"
          className="flex items-center gap-2 rounded-full border border-[var(--border)] px-5 py-2.5 text-sm font-semibold transition-colors hover:bg-[var(--surface-2)]"
          onClick={() => {
            void navigator.clipboard?.writeText(buildReportMarkdown(run)).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            });
          }}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy report"}
        </button>
        {voiceSynthesisSupported() &&
          (speakingNowState ? (
            <button
              type="button"
              onClick={stopSpeaking}
              aria-label="Stop reading the report aloud"
              className="flex items-center gap-2 rounded-full border border-[var(--border)] px-5 py-2.5 text-sm font-semibold transition-colors hover:bg-[var(--surface-2)]"
            >
              <Square size={14} /> Stop reading
            </button>
          ) : (
            <button
              type="button"
              onClick={() => speakText(`${str(f.title)}. ${str(f.summary)}`)}
              aria-label="Read the report summary aloud"
              className="flex items-center gap-2 rounded-full border border-[var(--border)] px-5 py-2.5 text-sm font-semibold transition-colors hover:bg-[var(--surface-2)]"
            >
              <Volume2 size={15} /> Read summary aloud
            </button>
          ))}
        <span className="font-telemetry ml-auto text-[11px] text-[var(--dim)]">
          {formatDuration(run.durationMs)} total · {run.messages.length} messages · {run.retryCount} retries
        </span>
      </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Site-wide minimal 3D backdrop: a few simple vector shapes — one ring,
// one diamond, one cube outline, a handful of dots on two thin lines —
// spread sparsely over the whole viewport, behind every view. Inline SVG
// scales infinitely, so the 3D design stays crisp at 4K instead of a
// stretched photo going blurry. Kept very faint so content stays first.
// ---------------------------------------------------------------------------

function SiteBackdrop3D() {
  return (
    <div className="site-3d-bg" aria-hidden="true">
      <span className="glow-blob glow-cyan right-[-120px] top-[-80px] h-72 w-72 opacity-25" />
      <span className="glow-blob glow-royal bottom-[-100px] left-[-80px] h-64 w-64 opacity-20" />
      <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
        <g className="drift-3d" stroke="var(--accent-2)" opacity="0.16">
          <circle cx="1210" cy="150" r="86" strokeWidth="1.4" />
          <circle cx="1210" cy="150" r="52" strokeWidth="1" opacity="0.6" />
          <circle cx="1210" cy="150" r="4" fill="var(--accent-2)" stroke="none" />
          <path d="M1290 620l52 30v60l-52 30-52-30v-60z" strokeWidth="1.4" />
          <path d="M1290 620v90M1238 650l52 30 52-30" strokeWidth="1" opacity="0.6" />
        </g>
        <g className="drift-3d-b" stroke="var(--accent-2)" opacity="0.13">
          <path d="M170 690l44-58 44 58-44 58z" strokeWidth="1.4" />
          <circle cx="214" cy="690" r="4" fill="var(--accent-2)" stroke="none" />
          <circle cx="118" cy="240" r="34" strokeWidth="1.2" />
        </g>
        <g stroke="var(--accent-2)" opacity="0.12">
          <path d="M118 240 L1210 150" strokeWidth="0.8" strokeDasharray="2 10" />
          <path d="M214 690 L1290 680" strokeWidth="0.8" strokeDasharray="2 10" />
          <circle cx="664" cy="195" r="3" fill="var(--accent-2)" stroke="none" />
          <circle cx="752" cy="685" r="3" fill="var(--accent-2)" stroke="none" />
          <circle cx="420" cy="120" r="2.4" fill="var(--accent-2)" stroke="none" />
          <circle cx="1020" cy="800" r="2.4" fill="var(--accent-2)" stroke="none" />
        </g>
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Landing hero 3D artwork — THEME-AWARE vector scene (v33 redesign).
//
// DIFFERENT scene from v32 (glass cube / diamond / rings): this is an
// "aurora orbit" — flowing layered waves, a tilted torus with orbiting
// spheres, and a luminous central orb, with a particle field. Minimal,
// clean and abstract, meant to look stunning at 4K.
// It is inline SVG drawn entirely from the active theme's CSS variables
// (--bg, --surface, --surface-2, --accent, --accent-2, --data), which
// Settings re-points live on <html>, so the waves, torus, orb and glow
// all recolour instantly with every one of the 8 themes, and stay crisp
// at 4K because they are vectors, not a stretched photo. No hex colour
// literals anywhere in this component. Gradient ids are per-instance
// (useId) because the artwork is used three times on one page.
// Default view is Amber Dark with a green accent (THEMES.amber).
// ---------------------------------------------------------------------------
function HeroArt3D({
  className,
  style,
  ariaHidden = true,
}: {
  className?: string;
  style?: React.CSSProperties;
  ariaHidden?: boolean;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const bgId = `hero-bg-${uid}`;
  const glowId = `hero-glow-${uid}`;
  const orbId = `hero-orb-${uid}`;
  const waveId = `hero-wave-${uid}`;
  return (
    <svg
      viewBox="0 0 960 640"
      preserveAspectRatio="xMidYMid slice"
      className={className}
      style={style}
      aria-hidden={ariaHidden}
      role="presentation"
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" style={{ stopColor: "var(--surface-2)" }} />
          <stop offset="55%" style={{ stopColor: "var(--surface)" }} />
          <stop offset="100%" style={{ stopColor: "var(--bg)" }} />
        </linearGradient>
        <radialGradient id={glowId} cx="0.68" cy="0.38" r="0.55">
          <stop offset="0%" style={{ stopColor: "var(--accent-2)", stopOpacity: 0.42 }} />
          <stop offset="100%" style={{ stopColor: "var(--accent-2)", stopOpacity: 0 }} />
        </radialGradient>
        <radialGradient id={orbId} cx="0.38" cy="0.35" r="0.75">
          <stop offset="0%" style={{ stopColor: "var(--accent-2)" }} />
          <stop offset="55%" style={{ stopColor: "var(--accent)" }} />
          <stop offset="100%" style={{ stopColor: "var(--accent)", stopOpacity: 0.55 }} />
        </radialGradient>
        <linearGradient id={waveId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" style={{ stopColor: "var(--accent)" }} />
          <stop offset="55%" style={{ stopColor: "var(--accent-2)" }} />
          <stop offset="100%" style={{ stopColor: "var(--data)" }} />
        </linearGradient>
      </defs>
      <rect width="960" height="640" fill={`url(#${bgId})`} />
      <rect width="960" height="640" fill={`url(#${glowId})`} />
      {/* Particle field */}
      <g fill="var(--accent-2)">
        <circle cx="90" cy="110" r="3.5" opacity="0.8" />
        <circle cx="170" cy="70" r="2.5" opacity="0.55" />
        <circle cx="260" cy="140" r="2" opacity="0.45" />
        <circle cx="340" cy="80" r="3" opacity="0.65" />
        <circle cx="470" cy="120" r="2" opacity="0.4" />
        <circle cx="760" cy="90" r="3" opacity="0.6" />
        <circle cx="880" cy="140" r="2.5" opacity="0.5" />
        <circle cx="120" cy="300" r="2.5" opacity="0.5" />
        <circle cx="210" cy="380" r="2" opacity="0.4" />
        <circle cx="880" cy="430" r="3" opacity="0.55" />
        <circle cx="760" cy="470" r="2" opacity="0.4" />
        <circle cx="60" cy="470" r="2" opacity="0.35" />
      </g>
      {/* Small abstract rings, top left */}
      <g fill="none" stroke="var(--accent-2)" strokeWidth="2">
        <circle cx="180" cy="180" r="36" opacity="0.7" />
        <circle cx="245" cy="245" r="18" opacity="0.5" />
      </g>
      {/* Tilted torus with orbiting spheres */}
      <g transform="rotate(-16 620 250)">
        <ellipse cx="620" cy="250" rx="245" ry="82" fill="none" stroke="var(--accent-2)" strokeWidth="3" opacity="0.85" />
        <ellipse cx="620" cy="250" rx="205" ry="64" fill="none" stroke="var(--accent)" strokeWidth="1.5" opacity="0.5" />
        <ellipse cx="620" cy="250" rx="245" ry="82" fill="var(--accent)" fillOpacity="0.05" />
      </g>
      {/* Light beams from the orb down to the waves */}
      <g stroke="var(--accent-2)" strokeWidth="1.5" opacity="0.35" fill="none">
        <path d="M620 312 L520 470" />
        <path d="M620 312 L700 470" />
        <path d="M620 312 L620 460" />
      </g>
      {/* Luminous central orb */}
      <circle cx="620" cy="250" r="62" fill={`url(#${orbId})`} />
      <circle cx="620" cy="250" r="62" fill="none" stroke="var(--accent-2)" strokeWidth="2" opacity="0.8" />
      <circle cx="598" cy="228" r="14" fill="var(--accent-2)" opacity="0.55" />
      {/* Orbiting spheres on the torus */}
      <g>
        <circle cx="838" cy="192" r="15" fill="var(--accent)" opacity="0.95" />
        <circle cx="806" cy="338" r="10" fill="var(--accent-2)" opacity="0.9" />
        <circle cx="418" cy="168" r="12" fill="var(--data)" opacity="0.95" />
        <circle cx="436" cy="342" r="9" fill="var(--accent-2)" opacity="0.85" />
        <circle cx="700" cy="118" r="8" fill="var(--accent-2)" opacity="0.8" />
        <circle cx="556" cy="382" r="7" fill="var(--accent)" opacity="0.85" />
      </g>
      {/* Flowing layered aurora waves */}
      <g fill="none" strokeLinecap="round">
        <path d="M-20 470 C 160 430, 300 510, 480 470 S 800 430, 980 480" stroke={`url(#${waveId})`} strokeWidth="3.5" opacity="0.95" />
        <path d="M-20 512 C 180 472, 340 552, 520 512 S 820 472, 980 522" stroke="var(--accent)" strokeWidth="4.5" opacity="0.8" />
        <path d="M-20 552 C 200 516, 360 588, 540 552 S 840 516, 980 562" stroke="var(--data)" strokeWidth="3" opacity="0.7" />
      </g>
      <path d="M-20 585 C 220 548, 420 618, 620 585 S 880 548, 980 592 L980 640 L-20 640 Z" fill="var(--accent)" fillOpacity="0.14" />
      <path d="M-20 610 C 240 580, 440 632, 640 608 S 880 582, 980 612 L980 640 L-20 640 Z" fill="var(--accent-2)" fillOpacity="0.09" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// App shell types
// ---------------------------------------------------------------------------

type View =
  | "orchestra"
  | "overview"
  | "workspace"
  | "tasks"
  | "conversations"
  | "settings"
  | "help"
  | "about"
  | "contact"
  | "security"
  | "privacy"
  | "terms";

type ThemeKey = "amber" | "matte" | "ocean" | "steel" | "pink" | "purple" | "green" | "navy";

const THEME_KEYS: ThemeKey[] = ["amber", "green", "matte", "ocean", "steel", "pink", "purple", "navy"];

// Every theme re-points the WHOLE token set — page background, surfaces,
// borders, text, accents, the page washes behind everything and the glow
// orbs — so picking one in Settings re-skins the entire app, not just the
// accent color. The green and navy themes are dark themes with deep dark
// backgrounds; pink and purple are dark too, in their own hues.
// Amber Dark with a green accent is the site default: it is the base
// palette in theme.css (:root) and the fallback when a visitor has no
// saved theme, so everyone opening the site lands on amber + green.
const THEMES: Record<ThemeKey, { label: string; tokens: Record<string, string> }> = {
  amber: {
    label: "Amber Dark",
    tokens: {
      "--bg": "#120b02", "--surface": "#1e1404", "--surface-2": "#2a1c07", "--surface-3": "#3d280a",
      "--text": "#fff7e6", "--dim": "#e8cfa0", "--border": "#7a5a1a",
      "--accent": "#2fe07a", "--accent-2": "#7dffc4", "--accent-ink": "#02150a", "--on-accent": "#02150a", "--data": "#6fe3a5",
      "--wash-1": "rgba(245,158,11,0.38)", "--wash-2": "rgba(251,191,36,0.18)", "--wash-3": "rgba(180,83,9,0.22)", "--wash-4": "rgba(217,119,6,0.26)",
      "--glow-1a": "rgba(125,255,196,0.8)", "--glow-1b": "rgba(47,224,122,0.25)", "--glow-2a": "rgba(30,200,110,0.9)", "--glow-2b": "rgba(0,120,70,0.3)", "--glow-3a": "rgba(90,240,160,0.55)", "--glow-3b": "rgba(47,224,122,0.2)",
    },
  },
  matte: {
    label: "Electric Blue",
    tokens: {
      "--bg": "#030c26", "--surface": "#0a1e4a", "--surface-2": "#10295e", "--surface-3": "#1a3f8f",
      "--text": "#f0f6ff", "--dim": "#a9c6f5", "--border": "#2b5cb8",
      "--accent": "#2f7bff", "--accent-2": "#3ee6ff", "--accent-ink": "#02122e", "--on-accent": "#02122e", "--data": "#7cc4ff",
      "--wash-1": "rgba(47,140,255,0.5)", "--wash-2": "rgba(62,230,255,0.22)", "--wash-3": "rgba(80,60,255,0.2)", "--wash-4": "rgba(30,110,255,0.28)",
      "--glow-1a": "rgba(62,230,255,0.85)", "--glow-1b": "rgba(47,140,255,0.25)", "--glow-2a": "rgba(64,120,255,0.9)", "--glow-2b": "rgba(80,60,255,0.3)", "--glow-3a": "rgba(130,90,255,0.65)", "--glow-3b": "rgba(47,140,255,0.2)",
    },
  },
  ocean: {
    label: "Ocean Bright",
    tokens: {
      "--bg": "#021a2b", "--surface": "#062a42", "--surface-2": "#0a3857", "--surface-3": "#115073",
      "--text": "#effaff", "--dim": "#a5d8f2", "--border": "#1d6ea8",
      "--accent": "#1e9dff", "--accent-2": "#37f2ff", "--accent-ink": "#02141f", "--on-accent": "#02141f", "--data": "#6fd8ff",
      "--wash-1": "rgba(30,157,255,0.45)", "--wash-2": "rgba(55,242,255,0.2)", "--wash-3": "rgba(0,120,200,0.22)", "--wash-4": "rgba(0,90,180,0.26)",
      "--glow-1a": "rgba(55,242,255,0.85)", "--glow-1b": "rgba(30,157,255,0.25)", "--glow-2a": "rgba(20,140,230,0.9)", "--glow-2b": "rgba(0,100,190,0.3)", "--glow-3a": "rgba(60,200,255,0.6)", "--glow-3b": "rgba(30,157,255,0.2)",
    },
  },
  steel: {
    label: "Sky Glow",
    tokens: {
      "--bg": "#04122e", "--surface": "#0d2450", "--surface-2": "#143264", "--surface-3": "#1e4a94",
      "--text": "#f2f8ff", "--dim": "#bcd8fb", "--border": "#3570c4",
      "--accent": "#5ea8ff", "--accent-2": "#7ef0ff", "--accent-ink": "#04122e", "--on-accent": "#04122e", "--data": "#9fd0ff",
      "--wash-1": "rgba(94,168,255,0.45)", "--wash-2": "rgba(126,240,255,0.2)", "--wash-3": "rgba(70,110,255,0.2)", "--wash-4": "rgba(60,120,255,0.26)",
      "--glow-1a": "rgba(126,240,255,0.85)", "--glow-1b": "rgba(94,168,255,0.25)", "--glow-2a": "rgba(110,160,255,0.9)", "--glow-2b": "rgba(70,110,255,0.3)", "--glow-3a": "rgba(150,190,255,0.6)", "--glow-3b": "rgba(94,168,255,0.2)",
    },
  },
  pink: {
    label: "Metallic Pink",
    tokens: {
      "--bg": "#1c0514", "--surface": "#2b0a20", "--surface-2": "#3a0f2c", "--surface-3": "#571a42",
      "--text": "#fff0f7", "--dim": "#f0b8d4", "--border": "#8a2f63",
      "--accent": "#f0569b", "--accent-2": "#ffc2dd", "--accent-ink": "#2b0218", "--on-accent": "#2b0218", "--data": "#ff9ec7",
      "--wash-1": "rgba(240,86,155,0.42)", "--wash-2": "rgba(255,194,221,0.18)", "--wash-3": "rgba(190,40,120,0.22)", "--wash-4": "rgba(150,30,95,0.26)",
      "--glow-1a": "rgba(255,178,216,0.85)", "--glow-1b": "rgba(240,86,155,0.28)", "--glow-2a": "rgba(236,72,153,0.9)", "--glow-2b": "rgba(160,30,100,0.3)", "--glow-3a": "rgba(255,120,190,0.6)", "--glow-3b": "rgba(240,86,155,0.2)",
    },
  },
  purple: {
    label: "Royal Purple",
    tokens: {
      "--bg": "#12042a", "--surface": "#1d0a42", "--surface-2": "#290f56", "--surface-3": "#3d1a78",
      "--text": "#f4efff", "--dim": "#c9b3f5", "--border": "#5b34a8",
      "--accent": "#8b5cf6", "--accent-2": "#d8b4fe", "--accent-ink": "#170433", "--on-accent": "#170433", "--data": "#b79aff",
      "--wash-1": "rgba(139,92,246,0.45)", "--wash-2": "rgba(216,180,254,0.18)", "--wash-3": "rgba(110,50,220,0.24)", "--wash-4": "rgba(90,40,190,0.28)",
      "--glow-1a": "rgba(216,180,254,0.8)", "--glow-1b": "rgba(139,92,246,0.28)", "--glow-2a": "rgba(150,100,250,0.9)", "--glow-2b": "rgba(100,45,210,0.32)", "--glow-3a": "rgba(190,130,255,0.6)", "--glow-3b": "rgba(139,92,246,0.2)",
    },
  },
  green: {
    label: "Emerald Dark",
    tokens: {
      "--bg": "#02140c", "--surface": "#06231a", "--surface-2": "#0a2f22", "--surface-3": "#114233",
      "--text": "#ecfdf3", "--dim": "#a7dcc0", "--border": "#1c6b4a",
      "--accent": "#2fe07a", "--accent-2": "#7dffc4", "--accent-ink": "#02150a", "--on-accent": "#02150a", "--data": "#6fe3a5",
      "--wash-1": "rgba(47,224,122,0.35)", "--wash-2": "rgba(125,255,196,0.15)", "--wash-3": "rgba(0,140,80,0.22)", "--wash-4": "rgba(0,110,60,0.26)",
      "--glow-1a": "rgba(125,255,196,0.8)", "--glow-1b": "rgba(47,224,122,0.25)", "--glow-2a": "rgba(30,200,110,0.9)", "--glow-2b": "rgba(0,120,70,0.3)", "--glow-3a": "rgba(90,240,160,0.55)", "--glow-3b": "rgba(47,224,122,0.2)",
    },
  },
  navy: {
    label: "Midnight Navy",
    tokens: {
      "--bg": "#010614", "--surface": "#050f27", "--surface-2": "#081736", "--surface-3": "#0e2450",
      "--text": "#e8f0ff", "--dim": "#93aedd", "--border": "#1e4486",
      "--accent": "#3b82f6", "--accent-2": "#7cc4ff", "--accent-ink": "#010a1e", "--on-accent": "#010a1e", "--data": "#5b9cf5",
      "--wash-1": "rgba(59,130,246,0.4)", "--wash-2": "rgba(124,196,255,0.16)", "--wash-3": "rgba(30,70,180,0.22)", "--wash-4": "rgba(20,60,160,0.26)",
      "--glow-1a": "rgba(124,196,255,0.8)", "--glow-1b": "rgba(59,130,246,0.25)", "--glow-2a": "rgba(50,110,230,0.9)", "--glow-2b": "rgba(25,60,170,0.32)", "--glow-3a": "rgba(100,150,255,0.55)", "--glow-3b": "rgba(59,130,246,0.2)",
    },
  },
};

type WorkspaceSettings = {
  name: string;
  shade: ThemeKey;
  reduceMotion: boolean;
  notifyTaskUpdates: boolean;
  notifyProductUpdates: boolean;
  notifyMarketing: boolean;
  voiceReadReports: boolean;
};

// One labelled on/off switch, used across Settings (notifications, voice,
// motion). A real button with switch semantics so it works by touch,
// mouse and keyboard alike.
function SettingsSwitch({
  label,
  description,
  checked,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 py-1">
      <p className="min-w-0 flex-1 text-sm">
        <span className="font-bold">{label}</span>
        <span className="block text-[13px] text-[var(--dim)]">{description}</span>
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={onToggle}
        className="relative h-7 w-12 shrink-0 rounded-full border border-[var(--border)] transition-colors"
        style={{ background: checked ? "var(--accent)" : "var(--surface-3)" }}
      >
        <span
          className="absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-white shadow transition-all"
          style={{ left: checked ? "24px" : "3px" }}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}

const NAV_GROUPS: { caption: string; items: { key: View; label: string; mark: MarkKind }[] }[] = [
  { caption: "ORCHESTRA", items: [{ key: "orchestra", label: "Orchestra", mark: "orbit" }] },
  {
    caption: "PLATFORM",
    items: [
      { key: "overview", label: "Overview", mark: "grid" },
      { key: "workspace", label: "Workspace", mark: "frame" },
      { key: "tasks", label: "Tasks", mark: "lines" },
      { key: "conversations", label: "Conversations", mark: "arcs" },
    ],
  },
  { caption: "SYSTEM", items: [{ key: "settings", label: "Settings", mark: "target" }] },
  {
    caption: "SUPPORT",
    items: [
      { key: "help", label: "Help & FAQ", mark: "help" },
      { key: "about", label: "About", mark: "info" },
      { key: "contact", label: "Contact", mark: "mail" },
      { key: "security", label: "Security", mark: "shield" },
    ],
  },
  {
    caption: "LEGAL",
    items: [
      { key: "privacy", label: "Privacy", mark: "lock" },
      { key: "terms", label: "Terms", mark: "doc" },
    ],
  },
];

const VIEW_LABELS: Record<View, string> = {
  orchestra: "Orchestra",
  overview: "Overview",
  workspace: "Workspace",
  tasks: "Tasks",
  conversations: "Conversations",
  settings: "Settings",
  help: "Help & FAQ",
  about: "About",
  contact: "Contact",
  security: "Security",
  privacy: "Privacy",
  terms: "Terms",
};

// Suggested prompts from the shared project's home screen — each one
// fills the composer with a starter task the user completes and runs.
const SUGGESTED_PROMPTS: { label: string; mark: MarkKind; blurb: string; task: string }[] = [
  {
    label: "Research a topic",
    mark: "rings",
    blurb: "A briefing with the key facts, viewpoints and cited sources.",
    task: "Research this topic and prepare a briefing with the key facts, the main viewpoints and cited sources: ",
  },
  {
    label: "Summarize a document",
    mark: "lines",
    blurb: "Key points, decisions and actions from a file you attach.",
    task: "Summarize the attached document: pull out the key points, any decisions made, and anything that needs action, in a short structured brief.",
  },
  {
    label: "Analyze data",
    mark: "bars",
    blurb: "Real statistics and charts from a dataset, explained plainly.",
    task: "Analyze the attached dataset: compute the key statistics, chart the main patterns, and explain what they mean and what to do about them.",
  },
  {
    label: "Create a learning plan",
    mark: "split",
    blurb: "A staged plan with a daily schedule and progress checkpoints.",
    task: "Create a learning plan for this goal: break it into stages, schedule it day by day, and add checkpoints to test progress along the way. Goal: ",
  },
];

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function App() {
  const queryClient = useQueryClient();
  const [taskText, setTaskText] = useState("");
  const [contextText, setContextText] = useState("");
  const [showContext, setShowContext] = useState(false);
  const [attachment, setAttachment] = useState<AttachmentPayload | null>(null);
  const [attachmentPreviewUrl, setAttachmentPreviewUrl] = useState<string | null>(null);
  const [pdfBase64, setPdfBase64] = useState<string | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [editingDataset, setEditingDataset] = useState(false);
  const [showAttachmentText, setShowAttachmentText] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [selectedExampleKey, setSelectedExampleKey] = useState<string | null>(null);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [activeRunId, setActiveRunId] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ---- App shell: sidebar views, ⌘K palette, workspace settings ----
  const [view, setView] = useState<View>("orchestra");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [taskFilter, setTaskFilter] = useState("");
  const [taskStatus, setTaskStatus] = useState<"all" | "progress" | "completed" | "attention">("all");
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  // ---- Conversations (chats), Settings name, danger zone ----
  const [chatSearch, setChatSearch] = useState("");
  const [selectedChatId, setSelectedChatId] = useState<number | null>(null);
  const [composerChatId, setComposerChatId] = useState<number | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [yourName, setYourName] = useState("");
  const [yourNameMsg, setYourNameMsg] = useState<string | null>(null);
  const [confirmDeleteWorkspace, setConfirmDeleteWorkspace] = useState(false);
  const [workspaceDeletedMsg, setWorkspaceDeletedMsg] = useState<string | null>(null);
  // ---- Voice assistant ----
  // The mic is only touched after the user taps it (that tap is what makes
  // the browser ask for microphone permission). A "session" runs from that
  // tap until the user ends it: Spark listens, replies out loud, and —
  // when it asked a follow-up — listens again for the answer.
  const recognitionSupported = voiceRecognitionSupported();
  const synthesisSupported = voiceSynthesisSupported();
  const [voiceSession, setVoiceSession] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceThinking, setVoiceThinking] = useState(false);
  const [voiceHeard, setVoiceHeard] = useState("");
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(isSpeakingNow());
  const [voiceTurns, setVoiceTurns] = useState<{ role: "user" | "assistant"; text: string }[]>([]);
  // The voice panel is the always-visible home of a voice conversation:
  // it opens the moment Talk to Spark is tapped, on every view, right
  // above the floating mic button — status, Spark's messages and the
  // conversation. The assistant is voice-only: there is no typing box in
  // this panel. Before the panel existed, a blocked mic ended the session
  // with the only explanation written in small text inside the Orchestra
  // composer, so from anywhere else (or with the composer scrolled away)
  // the button simply looked dead.
  const [voicePanelOpen, setVoicePanelOpen] = useState(false);
  // True when the microphone can't be used in this browser view
  // (unsupported, blocked, or it never actually started). The panel then
  // shows a clear message saying so — never a typing fallback.
  const [voiceMicBlocked, setVoiceMicBlocked] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem("mao.voiceMuted") === "1";
    } catch {
      return false;
    }
  });
  const recognizerRef = useRef<Recognizer | null>(null);
  // Startup watchdog for the mic: if recognition neither starts, hears
  // anything nor errors within a few seconds, this browser view is
  // silently ignoring it — the watchdog says so on screen and ends the
  // session instead of leaving a "voice on" button that does nothing.
  const voiceStartWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceSessionRef = useRef(false);
  const voiceMutedRef = useRef(voiceMuted);
  const drivingRef = useRef(false);
  useEffect(() => subscribeSpeaking(setSpeaking), []);
  useEffect(() => {
    voiceMutedRef.current = voiceMuted;
    try {
      localStorage.setItem("mao.voiceMuted", voiceMuted ? "1" : "0");
    } catch {
      // Mute still applies for this session.
    }
  }, [voiceMuted]);
  const [settings, setSettings] = useState<WorkspaceSettings>(() => {
    try {
      const raw = localStorage.getItem("mao.settings");
      if (raw) {
        const p = JSON.parse(raw) as Partial<WorkspaceSettings>;
        let shade: ThemeKey = THEME_KEYS.includes(p.shade as ThemeKey)
          ? (p.shade as ThemeKey)
          : "amber";
        // v33 one-time migration: a saved Ocean Bright theme was left
        // behind by the earlier live theme tests, so Harsh kept landing
        // on ocean blue instead of the Amber Dark + green default he
        // asked for. Move those browsers to Amber Dark once; after this
        // flag is set, picking Ocean Bright again in Settings sticks.
        try {
          if (shade === "ocean" && localStorage.getItem("mao.themeMigratedV33") !== "1") {
            shade = "amber";
            localStorage.setItem("mao.themeMigratedV33", "1");
          }
        } catch {
          // Storage unavailable — the default below still applies.
        }
        return {
          name: typeof p.name === "string" && p.name.trim() ? p.name : "My Workspace",
          shade,
          reduceMotion: p.reduceMotion === true,
          notifyTaskUpdates: p.notifyTaskUpdates !== false,
          notifyProductUpdates: p.notifyProductUpdates !== false,
          notifyMarketing: p.notifyMarketing === true,
          voiceReadReports: p.voiceReadReports !== false,
        };
      }
    } catch {
      // No saved settings — fall through to defaults.
    }
    return {
      name: "My Workspace",
      shade: "amber",
      reduceMotion: false,
      notifyTaskUpdates: true,
      notifyProductUpdates: true,
      notifyMarketing: false,
      voiceReadReports: true,
    };
  });

  // Keep the module-level theme key in step before children render, so
  // chart colors match the theme the effect below applies.
  activeThemeKey = settings.shade;

  // Persist settings and apply them: the selected theme re-points every
  // color token on the root element (background, surfaces, borders, text,
  // accents, page washes, glow orbs), so the whole app changes at once;
  // reduced motion toggles the .motion-off kill switch.
  useEffect(() => {
    try {
      localStorage.setItem("mao.settings", JSON.stringify(settings));
    } catch {
      // Storage unavailable — settings still apply for this session.
    }
    const root = document.documentElement;
    for (const [token, value] of Object.entries(THEMES[settings.shade].tokens)) {
      root.style.setProperty(token, value);
    }
    root.classList.toggle("motion-off", settings.reduceMotion);
  }, [settings]);

  // ⌘K / Ctrl+K toggles the search palette from anywhere; Esc closes the
  // palette and the mobile drawer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
      if (e.key === "Escape") {
        setPaletteOpen(false);
        setSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- Accounts & sessions: name + email + an emailed code ----
  // The login asks only for the user's name and email address — no phone
  // number, no password. The account itself is saved in the workspace
  // database (server actions requestOtp / verifyOtp), so the same email
  // address signs back in on any visit. This browser keeps only the
  // session token and a cached copy of the profile for instant display;
  // the token is checked against the server on load.
  type Profile = {
    name: string | null;
    identifier: string;
    kind: "email" | "phone";
  };
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem("mao.token");
    } catch {
      return null;
    }
  });
  const [profile, setProfile] = useState<Profile | null>(() => {
    try {
      const raw = localStorage.getItem("mao.profile");
      if (raw) {
        const p = JSON.parse(raw) as Partial<Profile>;
        if (typeof p.identifier === "string" && (p.kind === "email" || p.kind === "phone")) {
          return {
            name: typeof p.name === "string" ? p.name : null,
            identifier: p.identifier,
            kind: p.kind,
          };
        }
      }
    } catch {
      // No cached profile.
    }
    return null;
  });
  const sessionQuery = useQuery({
    queryKey: ["session", token],
    queryFn: async () => api.getSession({ token: token ?? "" }),
    enabled: !!token,
  });
  useEffect(() => {
    if (!token || !sessionQuery.data) return;
    if (sessionQuery.data.account) {
      setProfile(sessionQuery.data.account);
      try {
        localStorage.setItem("mao.profile", JSON.stringify(sessionQuery.data.account));
      } catch {
        // Cache is best-effort.
      }
    } else {
      // The saved token is unknown or expired — drop it.
      try {
        localStorage.removeItem("mao.token");
        localStorage.removeItem("mao.profile");
      } catch {
        // Nothing to clear.
      }
      setToken(null);
      setProfile(null);
    }
  }, [sessionQuery.data, token]);

  const [authOpen, setAuthOpen] = useState(false);
  const [authStep, setAuthStep] = useState<"details" | "code">("details");
  // The login is email-only: name + email address, and the verification
  // code goes privately to that email. There is no phone option.
  const authKind = "email" as const;
  const [authName, setAuthName] = useState("");
  const [authIdentifier, setAuthIdentifier] = useState("");
  const [authCode, setAuthCode] = useState("");
  // Set once a real code has been delivered, so the code step can say
  // where it went ("Code sent to your email"). The code itself is never
  // sent to this client — it only exists in the user's inbox / messages.
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  // Live delivery state while a code is being sent: this screen polls
  // getOtpDelivery so the code step shows "sending…", then the true
  // "sent" channel — or the real failure reason — instead of assuming
  // the code arrived.
  const [otpDelivery, setOtpDelivery] = useState<{
    status: "sending" | "sent" | "failed";
    channel: string | null;
    note: string | null;
  } | null>(null);
  const otpPollRef = useRef(0);
  const [otpRound, setOtpRound] = useState(0);
  useEffect(() => {
    if (!otpDelivery || otpDelivery.status !== "sending") return;
    const pollId = ++otpPollRef.current;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (otpPollRef.current !== pollId) {
        clearInterval(timer);
        return;
      }
      if (tries > 70) {
        // Never stop polling in silence: if no delivery report has
        // arrived after ~4½ minutes, say so on the code step itself —
        // the user must always end up with a real status (sent, or the
        // reason it wasn't), never a "delivering…" line that quietly
        // gives up while no code and no error ever appear.
        clearInterval(timer);
        setOtpDelivery({
          status: "failed",
          channel: null,
          note: `Delivery was never confirmed — the email to ${authIdentifier.trim()} can't be confirmed as sent. On this server codes are sent by Resend; check that RESEND_API_KEY and OTP_EMAIL_FROM are set in Render → Environment, then resend.`,
        });
        return;
      }
      void (async () => {
        try {
          const d = await api.getOtpDelivery({
            identifier: authIdentifier.trim(),
            kind: authKind,
          });
          if (otpPollRef.current !== pollId) return;
          if (d.status === "sent" || d.status === "failed") {
            clearInterval(timer);
            setOtpDelivery({ status: d.status, channel: d.channel, note: d.note });
          }
        } catch {
          // A missed poll is not a delivery failure — keep trying.
        }
      })();
    }, 4000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otpDelivery?.status, otpRound, authIdentifier, authKind]);
  const [authError, setAuthError] = useState<string | null>(null);
  // Not an error: shown only when every code-delivery route is unavailable
  // (no provider on the server and the assistant could not be dispatched).
  // Kept separate from authError so the login page never greets the user
  // with a red failure for something that isn't their mistake — and the
  // dialog offers a plain way to carry on without signing in, since
  // nothing in the app requires an account.
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  // Resend wait: after a code is sent, Resend stays disabled for a short
  // countdown so codes can't be spammed; the button shows the seconds
  // left and re-enables itself.
  const [resendLeft, setResendLeft] = useState(0);
  useEffect(() => {
    if (resendLeft <= 0) return;
    const t = setTimeout(() => setResendLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendLeft]);
  // A failed delivery must never leave Resend locked behind the countdown:
  // the moment the delivery report says the code couldn't be sent, the
  // wait is cancelled so the user can retry (or switch method) at once.
  useEffect(() => {
    if (otpDelivery?.status === "failed") setResendLeft(0);
  }, [otpDelivery?.status]);

  const requestOtpMut = useMutation({
    mutationFn: async () =>
      await api.requestOtp({ identifier: authIdentifier.trim(), kind: authKind }),
    onSuccess: (data) => {
      if (data.delivery === "not_configured") {
        // Every delivery route is unavailable (no provider key on the
        // server and the assistant could not be dispatched): the code was
        // invalidated, so stay on the details step and explain it as a
        // calm notice — not a red error — with a clear way to carry on
        // without signing in. Nothing in the app needs an account.
        setOtpNotice(null);
        setOtpDelivery(null);
        setAuthError(null);
        setAuthNotice(
          "Sign-in codes couldn't be sent from this workspace just now — no delivery route is available on the server, so no code was sent. Everything in the app works without an account: tap “Continue without signing in” below, and try signing in again in a little while.",
        );
        return;
      }
      if (data.delivery === "agent") {
        // Standalone servers never return "agent" (no Muse assistant on
        // Render); treat it like a sent code so the user is not stranded.
        setOtpDelivery(null);
        setOtpNotice(
          `Verification code sent to ${authIdentifier.trim()} — enter it below. It expires in ${data.expiresInMinutes} minutes.`,
        );
        setAuthCode("");
        setAuthStep("code");
        setAuthError(null);
        setAuthNotice(null);
        setResendLeft(30);
        return;
      }
      setOtpDelivery(null);
      setOtpNotice(
        `Verification code sent to ${authIdentifier.trim()} — enter it below. It expires in ${data.expiresInMinutes} minutes.`,
      );
      setAuthCode("");
      setAuthStep("code");
      setAuthError(null);
      setAuthNotice(null);
      setResendLeft(30);
    },
    onError: (error) => setAuthError(error.message),
  });
  const verifyOtpMut = useMutation({
    mutationFn: async () =>
      await api.verifyOtp({
        identifier: authIdentifier.trim(),
        kind: authKind,
        code: authCode.trim(),
        name: authName.trim() || null,
      }),
    onSuccess: (data) => {
      try {
        localStorage.setItem("mao.token", data.token);
        localStorage.setItem("mao.profile", JSON.stringify(data.account));
      } catch {
        // Session still applies until the page is closed.
      }
      setToken(data.token);
      setProfile(data.account);
      setAuthOpen(false);
      setAuthError(null);
      setAuthNotice(null);
      setOtpNotice(null);
      setOtpDelivery(null);
      setAuthCode("");
    },
    onError: (error) => setAuthError(error.message),
  });
  const signOutMut = useMutation({
    mutationFn: async (t: string) => await api.signOutAccount({ token: t }),
  });

  function openAuth() {
    setAuthStep("details");
    setAuthError(null);
    setAuthNotice(null);
    setAuthCode("");
    setOtpNotice(null);
    setOtpDelivery(null);
    setResendLeft(0);
    setAuthOpen(true);
  }
  // The code step must never trap the user: Go back always returns to the
  // name + email step, so a wrong address can be fixed and a fresh code
  // requested.
  function backToDetails() {
    setAuthStep("details");
    setOtpNotice(null);
    setOtpDelivery(null);
    setAuthCode("");
    setAuthError(null);
    setAuthNotice(null);
    setResendLeft(0);
  }
  function sendCode() {
    if (!authName.trim()) {
      setAuthError("Enter your name.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authIdentifier.trim())) {
      setAuthError("Enter a valid email address.");
      return;
    }
    setAuthError(null);
    setAuthNotice(null);
    requestOtpMut.mutate();
  }
  function signOut() {
    setAccountMenuOpen(false);
    if (token) signOutMut.mutate(token);
    try {
      localStorage.removeItem("mao.token");
      localStorage.removeItem("mao.profile");
      // Drop the old device-only account keys from the previous sign-in.
      localStorage.removeItem("mao.account");
      localStorage.removeItem("mao.session");
    } catch {
      // Nothing to clear.
    }
    setToken(null);
    setProfile(null);
  }

  // ---- Login pops up on startup ----
  // When the app opens and nobody is signed in, the sign-in page comes up
  // on its own. A saved login is checked against the server first: if the
  // token is still valid the profile fills in and no popup is shown; if it
  // has expired (or there is no token at all) the sign-in opens once. The
  // ref keeps it to once per page load — closing the popup or signing out
  // does not bring it back until the next visit.
  const authAutoShownRef = useRef(false);
  useEffect(() => {
    if (authAutoShownRef.current) return;
    if (profile) {
      // Signed in — no login popup needed on this load.
      authAutoShownRef.current = true;
      return;
    }
    if (token && !sessionQuery.data && !sessionQuery.isError) {
      // A saved login exists but the server check hasn't answered yet.
      return;
    }
    authAutoShownRef.current = true;
    openAuth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, token, sessionQuery.data, sessionQuery.isError]);

  // ---- Contact form (opens the visitor's own email app) ----
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactMessage, setContactMessage] = useState("");
  const [contactError, setContactError] = useState<string | null>(null);

  const history = useQuery({
    queryKey: ["runs"],
    queryFn: () => api.listRuns({ limit: 20 }),
  });
  const runQuery = useQuery({
    queryKey: ["run", activeRunId],
    queryFn: () => api.getRun({ runId: activeRunId ?? 0 }),
    enabled: activeRunId != null,
  });
  const run = runQuery.data?.run ?? null;

  const planMut = useMutation({
    mutationFn: (args: {
      taskText: string;
      conversationId: number | null;
      exampleKey: string | null;
      datasetCsv: string | null;
      contextText: string | null;
      attachment: {
        name: string;
        kind: AttachmentKind;
        mimeType: string;
        textContent: string | null;
        image: { dataBase64: string; mimeType: string } | null;
        pageImages: { dataBase64: string; mimeType: string }[] | null;
        pdfBase64: string | null;
      } | null;
    }) => api.planRun(args),
    // No onError message here: a lost response does NOT mean the call
    // failed — the agents keep working on the server. startRun recovers
    // by finding and adopting the run the planning call created.
    onError: () => {},
  });
  const stepMut = useMutation({
    mutationFn: (args: { runId: number; stepId: number }) => api.executeStep(args),
    // No onError message here either: driveRun polls the run until the
    // step settles on the server before deciding anything failed, so the
    // "could not confirm the result" notice never pops up mid-run.
    onError: () => {},
  });
  const finalMut = useMutation({
    mutationFn: (args: { runId: number }) => api.finalizeRun(args),
    onError: () => {},
  });
  const deleteMut = useMutation({
    mutationFn: (args: { runId: number }) => api.deleteRun(args),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: ["runs"] });
      if (activeRunId === args.runId) setActiveRunId(null);
    },
    onError: (e) => setRunError(e instanceof Error ? e.message : String(e)),
  });

  // ---- Conversations (chats) ----
  const chatsQuery = useQuery({
    queryKey: ["conversations"],
    queryFn: () => api.listConversations({}),
  });
  const chatsList = chatsQuery.data?.conversations ?? [];
  const createChatMut = useMutation({
    mutationFn: async () => await api.createConversation({}),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      setSelectedChatId(data.conversation.id);
      setChatError(null);
    },
    onError: (e) => setChatError(e instanceof Error ? e.message : String(e)),
  });
  const deleteChatMut = useMutation({
    mutationFn: async (conversationId: number) => await api.deleteConversation({ conversationId }),
    onSuccess: (_data, conversationId) => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
      if (selectedChatId === conversationId) setSelectedChatId(null);
      if (composerChatId === conversationId) setComposerChatId(null);
    },
    onError: (e) => setChatError(e instanceof Error ? e.message : String(e)),
  });

  // ---- Settings: your name (saved to the account when signed in) ----
  useEffect(() => {
    if (profile?.name) {
      setYourName(profile.name);
      return;
    }
    try {
      setYourName(localStorage.getItem("mao.displayName") ?? "");
    } catch {
      setYourName("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.identifier, profile?.name]);
  const updateNameMut = useMutation({
    mutationFn: async (name: string) =>
      await api.updateAccountName({ token: token ?? "", name }),
    onSuccess: (data) => {
      if (data.account) {
        setProfile(data.account);
        try {
          localStorage.setItem("mao.profile", JSON.stringify(data.account));
        } catch {
          // Cache is best-effort.
        }
      }
      setYourNameMsg("Saved — your name is updated on your account.");
    },
    onError: (e) => setYourNameMsg(e instanceof Error ? e.message : String(e)),
  });
  function saveYourName() {
    const name = yourName.trim();
    if (!name) {
      setYourNameMsg("Enter your name first.");
      return;
    }
    setYourNameMsg(null);
    if (token) {
      updateNameMut.mutate(name);
    } else {
      try {
        localStorage.setItem("mao.displayName", name);
      } catch {
        // Device storage unavailable — the name still shows this session.
      }
      setYourNameMsg("Saved on this device — sign in to save it to your account.");
    }
  }

  // ---- Danger zone: delete the whole workspace's data ----
  const wipeMut = useMutation({
    mutationFn: async () => await api.wipeWorkspace({}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["runs"] });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      setActiveRunId(null);
      setSelectedChatId(null);
      setComposerChatId(null);
      setConfirmDeleteWorkspace(false);
      setSettings((s) => ({
        ...s,
        name: "My Workspace",
        notifyTaskUpdates: true,
        notifyProductUpdates: true,
        notifyMarketing: false,
      }));
      setWorkspaceDeletedMsg("Workspace deleted — all runs and conversations are gone. Your account and sign-in are kept.");
    },
    onError: (e) => setWorkspaceDeletedMsg(e instanceof Error ? e.message : String(e)),
  });

  function setAttachmentState(next: AttachmentPayload | null, previewUrl: string | null) {
    setAttachmentPreviewUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return previewUrl;
    });
    setAttachment(next);
    setPdfBase64(null);
    setEditingDataset(false);
    setShowAttachmentText(false);
  }

  function applyExample(ex: Example) {
    setSelectedExampleKey(ex.key);
    setTaskText(ex.taskText);
    setContextText(ex.contextText);
    setShowContext(true);
    if (ex.datasetCsv != null) {
      const rows = ex.datasetCsv.split(/\r?\n/).filter((l) => l.trim().length > 0).length - 1;
      setAttachmentState(
        {
          name: ex.datasetName ?? "dataset.csv",
          kind: "csv",
          mimeType: "text/csv",
          textContent: ex.datasetCsv,
          image: null,
          pageImages: null,
          summary: `CSV dataset · ${rows} data rows — the Data Agent computes statistics from it in code`,
          sizeLabel: "Built-in sample",
        },
        null,
      );
    } else {
      setAttachmentState(null, null);
    }
    setAttachmentError(null);
    setTaskError(null);
  }

  function clearComposer() {
    setSelectedExampleKey(null);
    setTaskText("");
    setContextText("");
    setAttachmentState(null, null);
    setAttachmentError(null);
    setTaskError(null);
  }

  // ---- Shell navigation ----
  function goTo(v: View) {
    setView(v);
    setSidebarOpen(false);
    setAccountMenuOpen(false);
  }
  function openRun(id: number, v: View = "workspace") {
    setActiveRunId(id);
    setView(v);
    setSidebarOpen(false);
    setAccountMenuOpen(false);
  }
  function newTask() {
    clearComposer();
    stopSpeaking();
    setActiveRunId(null);
    setComposerChatId(null);
    setView("orchestra");
    setSidebarOpen(false);
    setAccountMenuOpen(false);
    setTimeout(() => document.getElementById("task-input")?.focus(), 80);
  }

  async function onAttachFile(file: File) {
    setReadingFile(true);
    setAttachmentError(null);
    try {
      const payload = await readAttachmentFile(file);
      setAttachmentState(
        payload,
        payload.kind === "image" || payload.kind === "pdf"
          ? URL.createObjectURL(file)
          : null,
      );
      if (payload.kind === "pdf") {
        const encoded = await fileToBase64(file);
        setPdfBase64(encoded.dataBase64);
      }
      if (selectedExampleKey) setSelectedExampleKey(null);
    } catch (err) {
      setAttachmentError(
        err instanceof Error ? err.message : "That file could not be read.",
      );
    }
    setReadingFile(false);
  }

  async function refetchRun(runId: number): Promise<RunView | null> {
    try {
      const res = await api.getRun({ runId });
      return res.run;
    } catch {
      return null;
    }
  }

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  // Shown ONLY when a run truly cannot be checked anymore — never while an
  // agent is still working on the server.
  const UNCONFIRMED_MESSAGE =
    "The connection to the agents was interrupted and the run could not be checked. The run is saved below — tap Resume run to pick up from the last completed step.";

  // Polls the run until `stepId` leaves the "running" state (or the run
  // itself finishes or fails). Agent steps legitimately take 60–100
  // seconds on the server — longer than the window in which the client
  // can confirm a call's result — so a lost response ("could not confirm
  // the result") is normal mid-run and must be waited out, not shown as
  // an error. Returns the freshest view seen, or null when the run could
  // not be read at all during the whole window.
  async function pollStepSettled(
    runId: number,
    stepId: number,
    sync: (view: RunView) => void,
  ): Promise<RunView | null> {
    let last: RunView | null = null;
    for (let i = 0; i < 40; i++) {
      await sleep(4000);
      const fresh = await refetchRun(runId);
      if (!fresh) continue;
      last = fresh;
      sync(fresh);
      if (fresh.status === "failed" || fresh.status === "completed") {
        return fresh;
      }
      const s = fresh.steps.find((x) => x.id === stepId);
      if (!s || s.status !== "running") return fresh;
    }
    return last;
  }

  // Same wait, for the finalize call: polls until the run is completed or
  // failed on the server.
  async function pollRunFinished(
    runId: number,
    sync: (view: RunView) => void,
  ): Promise<RunView | null> {
    let last: RunView | null = null;
    for (let i = 0; i < 40; i++) {
      await sleep(4000);
      const fresh = await refetchRun(runId);
      if (!fresh) continue;
      last = fresh;
      sync(fresh);
      if (fresh.status === "completed" || fresh.status === "failed") {
        return fresh;
      }
    }
    return last;
  }

  // Drives a run from whatever state it is in: every agent step that has not
  // passed yet is executed (a step returned to the queue after a failed
  // validation attempt is called again — that second call is its retry, under
  // a fresh server deadline), then the run is finalized. Used both for a
  // fresh run and to resume one that was interrupted, so passed steps are
  // never re-done.
  //
  // A step call whose response is lost is NOT a failure: the agent keeps
  // working on the server, so the driver polls the run until the step
  // settles (passed, back in the queue for a retry, or failed) and only
  // then decides what to do. No error is shown while a step is still
  // running on the server.
  async function driveRun(initial: RunView): Promise<void> {
    let current = initial;
    const sync = (view: RunView) => {
      current = view;
      queryClient.setQueryData(["run", view.id], { run: view });
    };
    const agentSteps = () =>
      current.steps.filter(
        (s) => s.agent !== "Manager" && s.agent !== "Validation",
      );

    for (const step of agentSteps()) {
      let guard = 0;
      // v31: a step that already FAILED must still get one fresh
      // executeStep call when the run is resumed — the server resets
      // a failed run to 'running' and re-runs the step (with the
      // local fallback if Gemini is still unavailable). The old code
      // broke out of this loop as soon as it saw a failed run, so
      // "Resume run" visibly did nothing. Allow exactly one retry of
      // a failed step per drive, then stop if it fails again.
      let failedStepRetried = false;
      while (guard < 8) {
        guard += 1;
        const latest = current.steps.find((s) => s.id === step.id);
        if (!latest || latest.status === "passed") break;
        if (current.status === "failed") {
          if (latest.status === "failed" && !failedStepRetried) {
            failedStepRetried = true;
            // Fall through to the executeStep call below.
          } else {
            break;
          }
        }

        if (latest.status === "running") {
          // An earlier call is still working on this step on the server
          // (its response never arrived). Wait for it to settle instead
          // of showing an error or starting a duplicate attempt.
          const settled = await pollStepSettled(current.id, step.id, sync);
          if (!settled) {
            setRunError(UNCONFIRMED_MESSAGE);
            return;
          }
          if (settled.status === "failed") break;
          // Passed → the loop head breaks; queued → the loop calls the
          // step again (its retry); still running after the whole poll
          // window → the loop calls executeStep, which returns the
          // in-flight view (or restarts a stale attempt) server-side.
          continue;
        }

        try {
          const res = await stepMut.mutateAsync({
            runId: current.id,
            stepId: step.id,
          });
          sync(res.run);
          setRunError(null);
        } catch {
          // The response was lost while the step keeps running on the
          // server. Poll until the step settles before believing
          // anything failed — most of the time it passes.
          const settled = await pollStepSettled(current.id, step.id, sync);
          if (!settled) {
            setRunError(UNCONFIRMED_MESSAGE);
            return;
          }
          if (settled.status === "failed") break;
          const after = settled.steps.find((s) => s.id === step.id);
          if (after?.status === "passed") setRunError(null);
          // passed / queued (retry) / still running: the loop head
          // re-reads the state and does the right next thing.
          continue;
        }
      }
      if (current.status === "failed") break;
    }

    if (
      current.status !== "failed" &&
      current.status !== "completed" &&
      agentSteps().length > 0 &&
      agentSteps().every((s) => s.status === "passed")
    ) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await finalMut.mutateAsync({ runId: current.id });
          sync(res.run);
          setRunError(null);
          break;
        } catch {
          // Same lost-response recovery as the steps: the Manager may
          // still be combining the report on the server.
          const settled = await pollRunFinished(current.id, sync);
          if (settled?.status === "completed") {
            setRunError(null);
            break;
          }
          if (settled?.status === "failed") break;
          if (!settled && attempt === 2) {
            setRunError(UNCONFIRMED_MESSAGE);
          }
          // Otherwise loop and call finalize again — it is a no-op on
          // the server if the run already completed.
        }
      }
    }
  }

  // If the planning call's response is lost, the run it created still
  // exists on the server. Poll the history for a run that was not there
  // before this attempt, with this task text, and adopt it once the
  // Manager finishes planning it.
  async function adoptPlannedRun(
    task: string,
    knownIds: Set<number>,
  ): Promise<RunView | null> {
    for (let i = 0; i < 40; i++) {
      await sleep(4000);
      let candidateId: number | null = null;
      try {
        const list = await api.listRuns({ limit: 20 });
        const candidate = list.runs.find(
          (r) => !knownIds.has(r.id) && r.taskText === task,
        );
        candidateId = candidate?.id ?? null;
      } catch {
        candidateId = null;
      }
      if (candidateId == null) continue;
      const view = await refetchRun(candidateId);
      if (!view) continue;
      if (view.status !== "planning") return view;
    }
    return null;
  }

  async function startRun(taskOverride?: string) {
    if (running) return;
    let task = (taskOverride ?? taskText).trim();
    if (!task && attachment) {
      // A file on its own is a complete instruction: attaching a file and
      // tapping Start Task must work without typing anything. The task is
      // filled in from the file kind, and shown in the box so the user can
      // see (and later edit) exactly what the team was asked to do.
      task =
        attachment.kind === "csv"
          ? "Analyze the attached dataset: compute the key statistics, chart the main patterns, and explain what they mean and what to do about them."
          : attachment.kind === "image"
            ? "Study the attached image and report everything the team needs from it: what it shows, every readable word and number transcribed exactly, and any data points it contains."
            : "Summarize the attached document: pull out the key points, any decisions made, and anything that needs action, in a short structured brief.";
      setTaskText(task);
    }
    if (!task) {
      setTaskError("Write the task first — or pick one of the real-world examples below.");
      return;
    }
    setTaskError(null);
    setRunError(null);
    setRunning(true);
    drivingRef.current = true;
    // Remember which runs already exist, so a planning call whose
    // response is lost can be recovered by adopting the run it created.
    const knownIds = new Set<number>();
    try {
      const list = await api.listRuns({ limit: 20 });
      for (const r of list.runs) knownIds.add(r.id);
    } catch {
      // Recovery just gets less precise; the call itself is unaffected.
    }
    try {
      const planned = await planMut.mutateAsync({
        taskText: task,
        conversationId: composerChatId,
        exampleKey: selectedExampleKey,
        datasetCsv: null,
        contextText: contextText.trim() ? contextText.trim() : null,
        attachment: attachment
          ? {
              name: attachment.name,
              kind: attachment.kind,
              mimeType: attachment.mimeType,
              textContent: attachment.textContent,
              image: attachment.image,
              pageImages: attachment.pageImages,
              pdfBase64: attachment.kind === "pdf" ? pdfBase64 : null,
            }
          : null,
      });
      setActiveRunId(planned.run.id);
      queryClient.setQueryData(["run", planned.run.id], planned);
      if (planned.run.status !== "failed") {
        await driveRun(planned.run);
      }
    } catch {
      // The planning response never arrived — but planning may still
      // have committed on the server. Adopt that run and drive it
      // instead of reporting an error.
      const adopted = await adoptPlannedRun(task, knownIds);
      if (adopted) {
        setActiveRunId(adopted.id);
        queryClient.setQueryData(["run", adopted.id], { run: adopted });
        if (adopted.status !== "failed") {
          await driveRun(adopted);
        } else if (adopted.error) {
          setRunError(adopted.error);
        }
      } else {
        setRunError(
          "The run could not be started — the planning call did not come back and no run was saved. Please tap Start Task again.",
        );
      }
    }
    setRunning(false);
    queryClient.invalidateQueries({ queryKey: ["runs"] });
  }

  async function resumeRun() {
    if (running || !run) return;
    setRunError(null);
    setRunning(true);
    drivingRef.current = true;
    const fresh = await refetchRun(run.id);
    if (fresh) {
      queryClient.setQueryData(["run", fresh.id], { run: fresh });
      await driveRun(fresh);
    } else {
      setRunError(
        "That run could not be reloaded just now — check your connection and tap Resume run again.",
      );
    }
    setRunning(false);
    queryClient.invalidateQueries({ queryKey: ["runs"] });
  }

  // ---- Voice assistant: Spark, out loud ----
  // Obvious commands (stop, mute, page names, "start task") are handled
  // right here so they feel instant; everything else goes to the
  // voiceReply action, which answers like Spark in chat — plain words, a
  // short follow-up question when something is unclear, and the best next
  // step. When Spark asks a follow-up, the mic opens again for the answer,
  // so the conversation keeps going until the user ends it.
  const voiceTurnsRef = useRef<{ role: "user" | "assistant"; text: string }[]>([]);
  const voiceReplyMut = useMutation({
    mutationFn: async (args: {
      message: string;
      turns: { role: "user" | "assistant"; text: string }[];
    }) =>
      await api.voiceReply({
        // Every field is clipped to the action's own limits before it is
        // sent: one long dictated task or one long earlier reply in the
        // history used to fail request validation, and from then on EVERY
        // voice reply failed the same way — the conversation was poisoned
        // until the long turn scrolled out of the history window.
        message: args.message.slice(0, 3900),
        view: VIEW_LABELS[view],
        composerText: taskText.trim().slice(0, 900),
        activeRunStatus: run?.status ?? null,
        turns: args.turns
          .slice(-8)
          .map((t) => ({ role: t.role, text: t.text.slice(0, 1900) })),
      }),
  });

  function pushVoiceTurn(role: "user" | "assistant", text: string) {
    const capped = text.length > 1000 ? text.slice(0, 1000) : text;
    voiceTurnsRef.current = [
      ...voiceTurnsRef.current.slice(-7),
      { role, text: capped },
    ];
    setVoiceTurns(voiceTurnsRef.current);
  }

  type VoiceResult = VoiceReply;

  // Spark's on-device safety net: if the reply call cannot be completed at
  // all (connection lost mid-call, service hiccup), Spark still answers
  // from the words the user actually said — a clear task fills the task
  // box, a question about the app gets the short answer, anything else
  // gets one clarifying question. The voice path never dead-ends.
  function localVoiceFallback(text: string): VoiceResult {
    const lower = text.toLowerCase();
    // "Start it / run that" with a task already in the box starts the run —
    // same case the server fallback handles, so a lost connection doesn't
    // turn a clear instruction into a clarifying question.
    if (
      /\b(start|run|begin|go ahead|launch)\b/.test(lower) &&
      /\b(task|it|that|this)\b/.test(lower) &&
      taskText.trim()
    ) {
      return {
        reply:
          "Starting your task now. The agents will take a couple of minutes, and I will read the summary when it is ready.",
        action: "start_task",
        taskText: null,
        view: null,
        followUp: false,
      };
    }
    if (/^(hi|hello|hey|namaste)\b/.test(lower) && text.length < 40) {
      return {
        reply:
          "Hello! I am Spark. Tell me one task — research, a plan, a report, an analysis — and my agent team will work on it. What would you like to do?",
        action: "none",
        taskText: null,
        view: null,
        followUp: true,
      };
    }
    if (
      /\b(what can you do|how do you work|how does (this|it) work|what is this app)\b/.test(lower)
    ) {
      return {
        reply:
          "Give me one task and my Manager splits it for research, data, coding and analysis agents, then combines everything into one report with charts and code. You can also attach a file — a spreadsheet, a PDF, a document or an image — and the team will work from it. What task shall we start with?",
        action: "none",
        taskText: null,
        view: null,
        followUp: true,
      };
    }
    const taskLike =
      text.trim().length >= 18 ||
      /\b(research|analyse|analyze|plan|create|make|build|write|summar|report|compare|find|prepare|design|calculate|list)\b/.test(lower);
    if (taskLike) {
      const taskText = text.charAt(0).toUpperCase() + text.slice(1);
      return {
        reply: `Got it — I have put that in the task box. Say start task when you are ready, or tell me anything you want changed.`,
        action: "fill_task",
        taskText,
        view: null,
        followUp: true,
      };
    }
    return {
      reply: `I heard you. Could you tell me a little more — is that a task you want the team to work on, or a question I can answer?`,
      action: "none",
      taskText: null,
      view: null,
      followUp: true,
    };
  }

  function clearVoiceStartWatchdog() {
    if (voiceStartWatchdogRef.current != null) {
      clearTimeout(voiceStartWatchdogRef.current);
      voiceStartWatchdogRef.current = null;
    }
  }

  function endVoiceSession() {
    clearVoiceStartWatchdog();
    voiceSessionRef.current = false;
    setVoiceSession(false);
    setVoiceMicBlocked(false);
    setVoicePanelOpen(false);
    recognizerRef.current?.stop();
    setListening(false);
  }

  // The microphone can't be used in this browser view (unsupported,
  // blocked, or it never actually started): the session ends, but the
  // panel stays open with a clear message saying so. There is no typing
  // fallback — the voice assistant is voice-only, so the way back in is
  // fixing the mic (or switching browser) and tapping Talk to Spark
  // again.
  function showMicUnavailable(message: string) {
    clearVoiceStartWatchdog();
    recognizerRef.current?.stop();
    setListening(false);
    voiceSessionRef.current = false;
    setVoiceSession(false);
    setVoiceMicBlocked(true);
    setVoicePanelOpen(true);
    setVoiceNote(message);
  }

  function startListening() {
    if (!voiceSessionRef.current || !recognitionSupported) return;
    setVoiceHeard("");
    clearVoiceStartWatchdog();
    // If the mic never actually starts — no start event, no result, no
    // error — this browser view is ignoring recognition (common inside an
    // app's built-in browser). Say so plainly in the panel rather than
    // leaving the button lit with nothing happening.
    voiceStartWatchdogRef.current = setTimeout(() => {
      voiceStartWatchdogRef.current = null;
      if (!voiceSessionRef.current) return;
      showMicUnavailable(
        "The microphone didn't start in this browser view — it may not allow mic access. Allow microphone access for this site in your browser settings, or open this page in Chrome or Edge, then tap Talk to Spark to try again.",
      );
    }, 6000);
    const rec = createRecognizer({
      onStart: () => clearVoiceStartWatchdog(),
      onInterim: (t) => {
        clearVoiceStartWatchdog();
        setVoiceHeard(t);
      },
      onFinal: (t) => {
        clearVoiceStartWatchdog();
        setVoiceHeard("");
        void handleVoiceFinal(t);
      },
      onError: (m, fatal) => {
        clearVoiceStartWatchdog();
        if (fatal) {
          // A blocked mic or a missing microphone can't fix itself on the
          // next listen: end the session and say so plainly in the panel.
          // The assistant is voice-only — there is no typing fallback.
          showMicUnavailable(m);
        } else {
          setVoiceNote(m);
        }
      },
      onEnd: () => {
        clearVoiceStartWatchdog();
        setListening(false);
      },
    });
    if (!rec) {
      clearVoiceStartWatchdog();
      showMicUnavailable(
        "The microphone isn't available in this browser view. Open this page in Chrome or Edge on desktop or Android to talk to Spark by voice.",
      );
      return;
    }
    recognizerRef.current = rec;
    setListening(true);
    rec.start();
  }

  // Speak a reply; when Spark ended with a follow-up question, reopen the
  // mic as soon as the speaking stops so the user can just answer.
  function speakAndMaybeListen(text: string, followUp: boolean) {
    const spoken = !voiceMutedRef.current && synthesisSupported ? speakText(text) : false;
    if (!spoken) {
      if (followUp && voiceSessionRef.current) {
        setTimeout(() => startListening(), 350);
      }
      return;
    }
    const unsub = subscribeSpeaking((now) => {
      if (!now) {
        unsub();
        if (followUp && voiceSessionRef.current) {
          setTimeout(() => startListening(), 250);
        }
      }
    });
  }

  function readCurrentReport() {
    if (run?.final) {
      pushVoiceTurn("assistant", `Reading the report: ${str(run.final.title)}`);
      setVoiceNote("Reading the report summary aloud — say “stop” or tap Stop speaking to end it.");
      speakText(`${str(run.final.title)}. ${str(run.final.summary)}`);
    } else {
      const msg = run
        ? "That run hasn't finished yet — I'll read the summary out loud automatically when it completes."
        : "There's no report open yet. Give me a task, and I'll read its summary when it's done.";
      pushVoiceTurn("assistant", msg);
      speakAndMaybeListen(msg, true);
    }
  }

  async function handleVoiceFinal(raw: string) {
    const text = raw.trim();
    if (!text) {
      if (voiceSessionRef.current) startListening();
      return;
    }
    pushVoiceTurn("user", text);
    const lower = text.toLowerCase().replace(/[.!?,]+$/g, "").trim();

    // Instant local commands — no server round-trip.
    if (
      /^(stop|mute)( speaking| reading| talking)?$/.test(lower) ||
      lower === "be quiet" ||
      lower === "stop talking"
    ) {
      stopSpeaking();
      setVoiceMuted(true);
      setVoiceNote("Voice muted — tap the speaker button to turn the sound back on.");
      return;
    }
    if (lower === "unmute" || lower === "sound on" || lower === "turn sound on") {
      setVoiceMuted(false);
      setVoiceNote("Voice sound on.");
      speakAndMaybeListen("Sound on. What would you like to do?", true);
      return;
    }
    if (
      /^(end|stop|close)( the)?( conversation| voice chat| session)$/.test(lower) ||
      lower === "goodbye" ||
      lower === "bye"
    ) {
      endVoiceSession();
      if (!voiceMutedRef.current) speakText("Okay — I'll be here when you need me.");
      setVoiceNote("Voice conversation ended.");
      return;
    }
    const nav = lower.match(
      /^(go to|open|show|take me to)\s+(the\s+)?(orchestra|overview|workspace|tasks?|conversations?|settings|help|about|contact|security|privacy|terms|home)(\s+page)?$/,
    );
    if (nav) {
      const word = nav[3] ?? "";
      const target: View =
        word === "home" || word === "orchestra"
          ? "orchestra"
          : word === "task" || word === "tasks"
            ? "tasks"
            : word === "conversation" || word === "conversations"
              ? "conversations"
              : (word as View);
      goTo(target);
      const label = VIEW_LABELS[target];
      pushVoiceTurn("assistant", `Opened ${label}.`);
      setVoiceNote(`Opened ${label}.`);
      speakAndMaybeListen(`Opened ${label}. Anything else you'd like?`, true);
      return;
    }
    if (/^(new task|start a new task|create a new task|fresh task)$/.test(lower)) {
      newTask();
      pushVoiceTurn("assistant", "Fresh task — what should the team work on?");
      speakAndMaybeListen("Fresh task. Tell me what the team should work on.", true);
      return;
    }
    if (/^(start|run|begin|launch)( the)?( task| it| orchestra)?$/.test(lower)) {
      if (taskText.trim()) {
        pushVoiceTurn("assistant", "Starting your task now.");
        setVoiceNote("Starting your task — the agents take about 2–3 minutes.");
        speakAndMaybeListen(
          "Starting your task now. The agents will take a couple of minutes, and I'll read the summary when it's ready.",
          false,
        );
        void startRun();
      } else {
        const msg = "The task box is empty — tell me what you'd like the team to do, and I'll set it up.";
        pushVoiceTurn("assistant", msg);
        speakAndMaybeListen(msg, true);
      }
      return;
    }
    if (
      /^(read|read out|speak)( the)?( report| summary| result)( aloud)?$/.test(lower) ||
      lower === "read it"
    ) {
      readCurrentReport();
      return;
    }

    // Everything else: Spark thinks and replies like in chat. If the reply
    // call cannot be completed at all, Spark answers on-device from the
    // words just spoken (localVoiceFallback) — the conversation never
    // dead-ends in an error message.
    setVoiceThinking(true);
    let res: VoiceResult;
    const callVoiceReply = () =>
      voiceReplyMut.mutateAsync({
        message: text,
        turns: voiceTurnsRef.current.slice(0, -1),
      });
    try {
      res = await callVoiceReply();
    } catch {
      // One retry before degrading: a single dropped request (connection
      // blip, service hiccup) used to drop the conversation straight to
      // the canned on-device answer even though a second attempt a moment
      // later would have produced Spark's real reply.
      try {
        res = await callVoiceReply();
      } catch {
        res = localVoiceFallback(text);
      }
    }
    try {
      pushVoiceTurn("assistant", res.reply);
      setVoiceNote(null);
      if (res.action === "navigate" && res.view && res.view in VIEW_LABELS) {
        goTo(res.view as View);
      }
      if (res.action === "read_report") {
        speakAndMaybeListen(res.reply, false);
        readCurrentReport();
        return;
      }
      if ((res.action === "fill_task" || res.action === "start_task") && res.taskText) {
        setTaskText(res.taskText);
        setSelectedExampleKey(null);
        setTaskError(null);
        if (view !== "orchestra") setView("orchestra");
      }
      if (res.action === "start_task") {
        const t = (res.taskText ?? taskText).trim();
        speakAndMaybeListen(res.reply, false);
        if (t) void startRun(t);
        return;
      }
      speakAndMaybeListen(res.reply, res.followUp);
    } finally {
      setVoiceThinking(false);
    }
  }

  function toggleVoiceSession() {
    if (voiceSessionRef.current) {
      if (listening || voiceThinking || speaking) {
        // Mid-conversation tap: end the session (and silence Spark).
        endVoiceSession();
        stopSpeaking();
        setVoiceNote("Voice assistant off.");
        return;
      }
      // The session is on but idle — e.g. Spark heard nothing and the mic
      // closed. Tapping again reopens the panel and listens again — it
      // never silently switches voice off.
      setVoicePanelOpen(true);
      setVoiceNote(null);
      startListening();
      return;
    }
    // Starting: the panel opens first, so whatever happens next — mic
    // prompt, listening state, or a blocked-mic explanation — is visible
    // right where the user tapped, on every view.
    setVoicePanelOpen(true);
    setVoiceMicBlocked(false);
    if (!recognitionSupported) {
      // No speech recognition in this browser view: say so plainly in
      // the panel. The assistant is voice-only — there is no typing
      // fallback to switch to.
      showMicUnavailable(
        "Voice isn't supported in this browser view, so Spark can't listen here. Open this page in Chrome or Edge on desktop or Android to talk to Spark by voice.",
      );
      return;
    }
    stopSpeaking();
    voiceSessionRef.current = true;
    setVoiceSession(true);
    setVoiceNote(null);
    // Start recognition right here, inside the tap: it asks for the
    // microphone itself. This must NOT wait on a getUserMedia call first —
    // in an app's built-in browser view that promise can hang forever (the
    // host never answers it), which left the button showing "voice on"
    // while the mic never opened and no prompt ever appeared.
    startListening();
  }

  // When a run the user started (or resumed) finishes, Spark reads the
  // report summary aloud — unless voice is muted or the read-out is off
  // in Settings. Merely opening an old run never triggers this.
  const prevRunStatusRef = useRef<string | null>(null);
  useEffect(() => {
    const status = run?.status ?? null;
    const prev = prevRunStatusRef.current;
    prevRunStatusRef.current = status;
    if (!run || prev === status) return;
    if (status === "completed" || status === "failed") {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      if (drivingRef.current) {
        drivingRef.current = false;
        if (
          status === "completed" &&
          run.final &&
          settings.voiceReadReports &&
          !voiceMutedRef.current
        ) {
          speakText(`${str(run.final.title)}. ${str(run.final.summary)}`);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.status, run?.id]);

  const datasetRows =
    attachment?.kind === "csv" && attachment.textContent != null
      ? attachment.textContent.split(/\r?\n/).filter((l) => l.trim().length > 0).length - 1
      : 0;
  const lastPassedIdx = run
    ? run.steps.reduce((acc, s, i) => (s.status === "passed" ? i : acc), -1)
    : -1;
  const runAgentSteps = run
    ? run.steps.filter((s) => s.agent !== "Manager" && s.agent !== "Validation")
    : [];
  const canResume =
    !!run &&
    !running &&
    run.status !== "completed" &&
    runAgentSteps.length > 0 &&
    (runAgentSteps.some((s) => s.status !== "passed") || !run.final);
  const stuckInPlanning =
    !!run &&
    !running &&
    run.status !== "completed" &&
    runAgentSteps.length === 0 &&
    !run.final;

  // ---- Shell data: sidebar recents, Tasks filter, ⌘K palette ----
  const runsList: RunSummary[] = history.data?.runs ?? [];
  const taskCounts = {
    completed: runsList.filter((r) => r.status === "completed").length,
    running: runsList.filter((r) => r.status === "planning" || r.status === "running").length,
    failed: runsList.filter((r) => r.status === "failed").length,
  };
  const filteredRuns = runsList.filter((r) => {
    if (
      taskFilter.trim() &&
      !(r.title ?? r.taskText).toLowerCase().includes(taskFilter.trim().toLowerCase())
    ) {
      return false;
    }
    if (taskStatus === "completed") return r.status === "completed";
    if (taskStatus === "progress") return r.status === "planning" || r.status === "running";
    if (taskStatus === "attention") return r.status === "failed";
    return true;
  });
  const filteredChats = chatsList.filter(
    (c) =>
      !chatSearch.trim() ||
      c.title.toLowerCase().includes(chatSearch.trim().toLowerCase()),
  );
  const selectedChat = chatsList.find((c) => c.id === selectedChatId) ?? null;
  const chatRuns = selectedChat
    ? runsList.filter((r) => r.conversationId === selectedChat.id)
    : [];
  const filteredLogRuns = runsList.filter(
    (r) =>
      !chatSearch.trim() ||
      (r.title ?? r.taskText).toLowerCase().includes(chatSearch.trim().toLowerCase()),
  );
  type PaletteItem = { key: string; label: string; hint: string; act: () => void };
  const paletteItems: PaletteItem[] = [];
  {
    const q = paletteQuery.trim().toLowerCase();
    const matches = (s: string) => !q || s.toLowerCase().includes(q);
    paletteItems.push({
      key: "new-task",
      label: "New Task",
      hint: "Start a fresh task in the composer",
      act: () => {
        newTask();
        setPaletteOpen(false);
      },
    });
    for (const group of NAV_GROUPS) {
      for (const item of group.items) {
        if (matches(item.label)) {
          paletteItems.push({
            key: `nav-${item.key}`,
            label: item.label,
            hint: "Go to page",
            act: () => {
              goTo(item.key);
              setPaletteOpen(false);
            },
          });
        }
      }
    }
    for (const ex of EXAMPLES) {
      if (matches(ex.label)) {
        paletteItems.push({
          key: `ex-${ex.key}`,
          label: ex.label,
          hint: "Use case — fills the composer",
          act: () => {
            applyExample(ex);
            setView("orchestra");
            setPaletteOpen(false);
          },
        });
      }
    }
    for (const r of runsList) {
      if (matches(r.title ?? r.taskText)) {
        paletteItems.push({
          key: `run-${r.id}`,
          label: r.title ?? r.taskText,
          hint: `Run #${r.id} · ${r.status}`,
          act: () => {
            openRun(r.id);
            setPaletteOpen(false);
          },
        });
      }
    }
    if (run && canResume && matches("resume run")) {
      paletteItems.push({
        key: "resume",
        label: `Resume run #${run.id}`,
        hint: "Pick up from the last completed step",
        act: () => {
          setPaletteOpen(false);
          void resumeRun();
        },
      });
    }
  }

  return (
    <div className="relative min-h-dvh bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {/* Ambient stage dressing: faint blueprint grid, a soft top glow and
          the minimal abstract 3D backdrop — simple vector shapes across
          the whole site, crisp at every resolution including 4K */}
      <div className="bg-blueprint pointer-events-none fixed inset-0 opacity-40" aria-hidden="true" />
      <div
        className="pointer-events-none fixed -top-40 left-1/2 h-[420px] w-[820px] -translate-x-1/2 rounded-full blur-3xl"
        style={{ background: "radial-gradient(closest-side, rgb(from var(--accent) r g b / 0.16), transparent)" }}
        aria-hidden="true"
      />
      <SiteBackdrop3D />

      {/* ================= App sidebar ================= */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[268px] flex-col border-r border-[var(--border)] shadow-[var(--shadow-pop)] lg:flex ${sidebarOpen ? "flex" : "hidden"}`}
        style={{ background: "linear-gradient(180deg, var(--surface-2), var(--surface) 30%)" }}
        aria-label="App navigation"
      >
        <div className="flex items-center gap-3 px-5 pb-4 pt-6">
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
            style={{
              borderColor: "rgb(from var(--accent-2) r g b / 0.4)",
              background: "linear-gradient(155deg, rgb(from var(--accent-2) r g b / 0.16), rgb(from var(--bg) r g b / 0.5))",
              boxShadow: "var(--shadow-node)",
            }}
          >
            <AbstractMark kind="orbit" size={20} color="var(--accent-2)" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-extrabold tracking-[0.16em]">
              MULTI-AGENT OS
            </span>
            <span className="block truncate text-[11px] text-[var(--dim)]">{settings.name}</span>
          </span>
          <button
            type="button"
            aria-label="Close menu"
            className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--text)] lg:hidden"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={15} />
          </button>
        </div>

        <div className="px-4">
          <button
            type="button"
            onClick={newTask}
            className="btn-3d flex w-full items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold"
            style={{
              background: "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
              color: "var(--accent-ink)",
            }}
          >
            <Plus size={15} /> New Task
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
        <nav className="mt-4 space-y-4 px-3" aria-label="Sections">
          {NAV_GROUPS.map((group) => (
            <div key={group.caption}>
              <p className="font-telemetry px-2 pb-1.5 text-[10px] font-semibold tracking-[0.22em] text-[var(--dim)]">
                {group.caption}
              </p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const active = view === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => goTo(item.key)}
                      aria-current={active ? "page" : undefined}
                      className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-sm font-semibold transition-colors"
                      style={{
                        background: active ? "rgb(from var(--accent) r g b / 0.16)" : "transparent",
                        color: active ? "var(--text)" : "var(--dim)",
                        boxShadow: active ? "inset 0 0 0 1px rgb(from var(--accent) r g b / 0.35)" : undefined,
                      }}
                    >
                      <AbstractMark
                        kind={item.mark}
                        size={16}
                        color={active ? "var(--accent-2)" : "var(--dim)"}
                      />
                      {item.label}
                      {item.key === "tasks" && runsList.length > 0 && (
                        <span className="font-telemetry ml-auto rounded-full border border-[var(--border)] px-1.5 py-px text-[10px] text-[var(--dim)]">
                          {runsList.length}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="mt-6 px-3 pb-2">
          <p className="font-telemetry px-2 pb-1.5 text-[10px] font-semibold tracking-[0.22em] text-[var(--dim)]">
            RECENT CHATS
          </p>
          {runsList.length === 0 && (
            <p className="px-2 text-[12px] leading-relaxed text-[var(--dim)]">
              No runs yet — start a task and its agent conversation will be kept here.
            </p>
          )}
          <div className="space-y-0.5">
            {runsList.slice(0, 8).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => openRun(r.id, "conversations")}
                aria-label={`Open conversation for run ${r.id}: ${r.title ?? r.taskText}`}
                className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface-2)]"
                style={{
                  background: activeRunId === r.id ? "rgb(from var(--accent) r g b / 0.1)" : "transparent",
                }}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{
                    background:
                      r.status === "completed"
                        ? "var(--pass)"
                        : r.status === "failed"
                          ? "var(--fail)"
                          : "var(--accent)",
                  }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                  {r.title ?? r.taskText}
                </span>
                <span className="font-telemetry shrink-0 text-[10px] text-[var(--dim)]">
                  {formatDate(r.createdAt)}
                </span>
              </button>
            ))}
          </div>
        </div>
        </div>

        {/* ---- Signed-in profile / sign-in entry ---- */}
        <div className="border-t border-[var(--border)] px-4 py-3.5">
          {profile ? (
            <div className="relative">
              {accountMenuOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Close account menu"
                    className="fixed inset-0 z-10 cursor-default"
                    onClick={() => setAccountMenuOpen(false)}
                  />
                  <div
                    className="absolute inset-x-0 bottom-full z-20 mb-2 overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-pop)]"
                    role="menu"
                    aria-label="Account menu"
                  >
                    <div className="border-b border-[var(--border)] px-4 py-3">
                      <p className="truncate text-sm font-bold">{profile.name ?? profile.identifier}</p>
                      <p className="truncate text-[12px] text-[var(--dim)]">
                        {profile.name ? profile.identifier : "Email account"}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-[var(--surface-2)]"
                      onClick={() => goTo("settings")}
                    >
                      <AbstractMark kind="target" size={15} color="var(--accent-2)" /> Account Settings
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-[var(--surface-2)]"
                      onClick={signOut}
                    >
                      <LogOut size={15} /> Sign out
                    </button>
                  </div>
                </>
              )}
              <button
                type="button"
                onClick={() => setAccountMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={accountMenuOpen}
                aria-label="Open account menu"
                className="flex w-full items-center gap-2.5 rounded-[10px] px-1 py-1 text-left transition-colors hover:bg-[var(--surface-2)]"
              >
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[12px] font-extrabold"
                  style={{
                    background: "linear-gradient(155deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
                    color: "var(--accent-ink)",
                    boxShadow: "var(--shadow-node)",
                  }}
                  aria-hidden="true"
                >
                  {(profile.name ?? profile.identifier)
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((w) => w.charAt(0).toUpperCase())
                    .join("")}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold">{profile.name ?? profile.identifier}</span>
                  <span className="block truncate text-[11px] text-[var(--dim)]">
                    {profile.name ? profile.identifier : "Email account"}
                  </span>
                </span>
                <ChevronDown
                  size={15}
                  className={`shrink-0 text-[var(--dim)] transition-transform ${accountMenuOpen ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          ) : (
            <div>
              <button
                type="button"
                onClick={() => openAuth()}
                className="w-full rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2 text-sm font-bold transition-colors hover:border-[var(--accent)]"
              >
                Log in
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-[var(--border)] px-5 py-4">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: running ? "var(--accent-2)" : "var(--pass)" }}
            aria-hidden="true"
          />
          <span className="text-[12px] text-[var(--dim)]">
            {running ? "Agents are working…" : "6 agents ready"}
            {runsList.length > 0 ? ` · ${runsList.length} runs on record` : ""}
          </span>
        </div>
      </aside>

      {/* ================= Main column ================= */}
      <div className="relative lg:pl-[268px]">
        <div
          className="sticky top-0 z-30 border-b border-[var(--border)]"
          style={{ background: "rgb(from var(--surface) r g b / 0.85)", backdropFilter: "blur(10px)" }}
        >
          <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-3 sm:px-6 min-[2000px]:max-w-[1500px] min-[3000px]:max-w-[1900px]">
            <button
              type="button"
              aria-label="Open menu"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--dim)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)] lg:hidden"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu size={16} />
            </button>
            <nav aria-label="Breadcrumb" className="font-telemetry flex items-center gap-2 text-[12px] tracking-wide text-[var(--dim)]">
              <span>Platform</span>
              <span aria-hidden="true">›</span>
              <span className="font-semibold text-[var(--text)]">{VIEW_LABELS[view]}</span>
            </nav>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Search runs, pages and use cases (Command K)"
              className="ml-auto flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] py-2 pl-4 pr-3 text-[13px] text-[var(--dim)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            >
              <Search size={14} />
              <span className="hidden sm:inline">Search runs, pages…</span>
              <span className="sm:hidden">Search</span>
              <kbd className="font-telemetry rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px]">
                ⌘K
              </kbd>
            </button>
            <span className="hidden items-center gap-2 rounded-full border border-[var(--border)] px-3 py-2 text-[12px] text-[var(--dim)] md:flex">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: running ? "var(--accent-2)" : "var(--pass)" }}
                aria-hidden="true"
              />
              {running ? "Agents working" : "Agents ready"}
            </span>
          </div>
        </div>

      <main className="relative mx-auto w-full max-w-6xl px-4 pb-14 pt-6 sm:px-6 sm:pt-8 min-[2000px]:max-w-[1500px] min-[3000px]:max-w-[1900px]">
        {view === "orchestra" && (
        <header>
          {/* ---- Minimal 3D hero deck: clean surface, the simple-shape
               artwork in a tilted frame on the right and a small report
               card floating in front of it in real perspective — the
               "one task in, a finished report out" picture, in 3D.
               The artwork is shown well under its native size so it
               stays crisp at 4K; the shapes around it are vector. ---- */}
          <div
            className="hud-frame stage relative overflow-hidden rounded-[22px] border border-[var(--border)] shadow-[var(--shadow-pop)]"
            style={{ background: "linear-gradient(155deg, var(--surface-2), var(--surface) 55%, var(--bg))" }}
          >
            <div className="bg-blueprint pointer-events-none absolute inset-0 opacity-35" aria-hidden="true" />
            <span className="glow-blob glow-cyan -right-10 -top-16 h-64 w-64 opacity-50" aria-hidden="true" />
            <span className="glow-blob glow-violet -left-14 bottom-[-60px] h-44 w-44 opacity-30" aria-hidden="true" />
            <div className="relative grid items-center gap-7 px-5 py-7 sm:px-9 sm:py-10 lg:grid-cols-[minmax(0,1fr)_370px] min-[2560px]:grid-cols-[minmax(0,1fr)_460px]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-telemetry flex items-center gap-2 rounded-full border px-3 py-1 text-[10px] font-semibold tracking-[0.22em]" style={{ borderColor: "rgb(from var(--accent-2) r g b / 0.45)", color: "var(--accent-2)", background: "rgb(from var(--bg) r g b / 0.55)" }}>
                  <span className="node-running h-1.5 w-1.5 rounded-full" style={{ background: "var(--accent-2)" }} aria-hidden="true" />
                  MULTI-AGENT CONTROL DECK
                </span>
                <span className="font-telemetry rounded-full border border-[var(--border)] px-3 py-1 text-[10px] tracking-[0.22em] text-[var(--dim)]" style={{ background: "rgb(from var(--bg) r g b / 0.55)" }}>
                  6 AGENTS · 1 SHARED STATE · VALIDATION ON EVERY HAND-OFF
                </span>
              </div>
              <h1 className="text-depth mt-5 max-w-2xl text-4xl font-extrabold leading-[1.08] tracking-tight sm:text-5xl min-[2560px]:text-6xl">
                One task in.
                <br />
                <span style={{ color: "var(--accent-2)" }}>A finished report out.</span>
              </h1>
              <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[var(--dim)]">
                Give the orchestra one task. The <strong className="text-[var(--text)]">Manager</strong> breaks
                it into subtasks, <strong className="text-[var(--text)]">Research, Data, Coding and Analysis</strong>{" "}
                agents do their parts in sequence — each one building on the last one's accepted output —{" "}
                <strong className="text-[var(--text)]">Validation</strong> checks the work, and you get one
                combined output: a report with charts, code or a plan.
              </p>
              <div className="preserve-3d mt-6 flex flex-wrap gap-2" aria-label="The agent team">
                {Object.entries(AGENT_META).map(([name, meta], i) => (
                  <span
                    key={name}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px] font-semibold ${i % 3 === 0 ? "float-y" : i % 3 === 1 ? "float-y-2" : "float-y-3"}`}
                    style={{
                      borderColor: `rgb(from ${meta.color} r g b / 0.33)`,
                      background: "rgb(from var(--bg) r g b / 0.72)",
                      boxShadow: "var(--shadow-node)",
                      backdropFilter: "blur(6px)",
                    }}
                  >
                    <AbstractMark kind={meta.mark} size={16} color={meta.color} />
                    {name}
                    <span className="font-normal text-[var(--dim)]">· {meta.role}</span>
                  </span>
                ))}
              </div>
            </div>

            {/* Right: minimal 3D artwork + floating report card */}
            <div className="preserve-3d relative mx-auto w-full max-w-[420px] lg:max-w-none" aria-hidden="true">
              <div
                className="hero-frame-3d relative overflow-hidden rounded-[18px] border shadow-[var(--shadow-pop)]"
                style={{ borderColor: "rgb(from var(--accent-2) r g b / 0.4)" }}
              >
                <HeroArt3D
                  className="hero-img-crisp hero-art-3d block aspect-[3/2] w-full"
                />
                <span className="font-telemetry absolute left-3 top-3 rounded-full border px-2.5 py-1 text-[9px] font-semibold tracking-[0.22em]" style={{ borderColor: "rgb(from var(--accent-2) r g b / 0.45)", color: "var(--accent-2)", background: "rgb(from var(--bg) r g b / 0.6)" }}>
                  ONE TASK IN
                </span>
              </div>
              <div
                className="hero-report-3d float-y absolute -bottom-5 -left-3 w-[190px] rounded-[14px] border border-[var(--border)] p-3.5 sm:-left-6"
                style={{ background: "var(--surface)", boxShadow: "var(--shadow-pop)" }}
              >
                <p className="font-telemetry flex items-center gap-1.5 text-[9px] font-semibold tracking-[0.2em]" style={{ color: "var(--accent-2)" }}>
                  <AbstractMark kind="seal" size={12} color="var(--pass)" /> REPORT OUT
                </p>
                <div className="mt-2.5 flex h-10 items-end gap-1.5">
                  {[38, 62, 48, 84, 100].map((h, i) => (
                    <span
                      key={i}
                      className="flex-1 rounded-t-[3px]"
                      style={{ height: `${h}%`, background: i === 4 ? "var(--accent)" : "rgb(from var(--accent) r g b / 0.4)" }}
                    />
                  ))}
                </div>
                <div className="mt-2.5 space-y-1.5">
                  <span className="block h-1.5 w-full rounded-full bg-[var(--surface-3)]" />
                  <span className="block h-1.5 w-3/4 rounded-full bg-[var(--surface-3)]" />
                </div>
              </div>
            </div>
            </div>
          </div>
        </header>
        )}

        {view === "overview" && (
        <section aria-label="Platform overview">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
                PLATFORM › OVERVIEW
              </p>
              <h2 className="text-depth mt-1.5 text-3xl font-extrabold tracking-tight">
                {settings.name} at a glance
              </h2>
              <p className="mt-1 max-w-xl text-sm leading-relaxed text-[var(--dim)]">
                Live counts from your own run history, the agent team on the deck, and
                your most recent orchestrations.
              </p>
            </div>
            <button
              type="button"
              onClick={newTask}
              className="btn-3d flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold"
              style={{
                background: "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
                color: "var(--accent-ink)",
              }}
            >
              <Plus size={15} /> New Task
            </button>
          </div>

          {/* ---- Telemetry stat deck (real counts from your run history) ---- */}
          <div className="stage mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Orchestra telemetry">
            {[
              { label: "AGENT ROLES ON THE DECK", value: "06", note: "Manager to Validation" },
              { label: "RUNS ON RECORD", value: String(history.data?.runs.length ?? 0).padStart(2, "0"), note: "Kept under Tasks" },
              { label: "RUNS COMPLETED", value: String((history.data?.runs ?? []).filter((r) => r.status === "completed").length).padStart(2, "0"), note: "Finished with a final report" },
              { label: "VALIDATION RETRIES", value: String((history.data?.runs ?? []).reduce((a, r) => a + r.retryCount, 0)).padStart(2, "0"), note: "Steps sent back and fixed" },
            ].map((s, i) => (
              <div
                key={s.label}
                className={`card-3d ${i % 3 === 0 ? "tilt-a" : i % 3 === 1 ? "tilt-b" : "tilt-c"} relative overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 shadow-[var(--shadow-panel)]`}
              >
                <span className="font-telemetry pointer-events-none absolute -right-1 -top-3 text-[44px] font-semibold text-white/[0.045]" aria-hidden="true">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <p className="font-telemetry text-[10px] font-semibold tracking-widest text-[var(--dim)]">{s.label}</p>
                <p className="pop-z-sm mt-1.5 text-3xl font-extrabold tracking-tight" style={{ color: "var(--accent-2)" }}>{s.value}</p>
                <p className="mt-0.5 text-[12px] text-[var(--dim)]">{s.note}</p>
              </div>
            ))}
          </div>

          {/* ---- Suggestion cards: tap one to fill the task box ---- */}
          <h3 className="font-telemetry mt-8 text-[12px] font-semibold tracking-widest text-[var(--dim)]">
            START WITH A SUGGESTION
          </h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {SUGGESTED_PROMPTS.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => {
                  setTaskText(s.task);
                  setSelectedExampleKey(null);
                  setTaskError(null);
                  setView("orchestra");
                  setTimeout(() => document.getElementById("task-input")?.focus(), 80);
                }}
                className="lift-3d rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left shadow-[var(--shadow-panel)] transition-colors hover:border-[var(--accent)]"
              >
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-xl border"
                  style={{
                    borderColor: "rgb(from var(--accent-2) r g b / 0.4)",
                    background: "linear-gradient(155deg, rgb(from var(--accent-2) r g b / 0.16), rgb(from var(--bg) r g b / 0.45))",
                  }}
                >
                  <AbstractMark kind={s.mark} size={18} color="var(--accent-2)" />
                </span>
                <span className="mt-2.5 block text-sm font-bold">{s.label}</span>
                <span className="mt-0.5 block text-[12px] leading-snug text-[var(--dim)]">{s.blurb}</span>
                <span className="font-telemetry mt-2 block text-[10px] font-semibold tracking-widest" style={{ color: "var(--accent-2)" }}>
                  FILLS THE TASK BOX →
                </span>
              </button>
            ))}
          </div>

          {/* ---- How it works: three tilted slabs ---- */}
          <ol className="stage mt-4 grid gap-3 sm:grid-cols-3" aria-label="How it works">
            {[
              {
                n: "1",
                title: "Pick a use case or write a task",
                body: "Tap any example below to fill everything in — or type your own task and attach a file.",
              },
              {
                n: "2",
                title: "Tap Start Task",
                body: "The Manager plans, then Research, Data, Coding and Analysis work in sequence, about 2–3 minutes.",
              },
              {
                n: "3",
                title: "Read or download the report",
                body: "One combined output with charts, tables and code — download it as a file or copy it.",
              },
            ].map((s, i) => (
              <li
                key={s.n}
                className={`card-3d ${i === 0 ? "tilt-a" : i === 1 ? "tilt-b" : "tilt-c"} flex gap-3.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 shadow-[var(--shadow-panel)]`}
              >
                <span
                  className="pop-z flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[14px] font-extrabold"
                  style={{ background: "linear-gradient(155deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))", color: "var(--accent-ink)", boxShadow: "var(--shadow-btn)" }}
                >
                  {s.n}
                </span>
                <span>
                  <span className="block text-[14px] font-bold leading-snug">{s.title}</span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-[var(--dim)]">{s.body}</span>
                </span>
              </li>
            ))}
          </ol>

          {/* ---- Agent team roster ---- */}
          <h3 className="font-telemetry mt-8 text-[12px] font-semibold tracking-widest text-[var(--dim)]">
            THE AGENT TEAM
          </h3>
          <div className="stage mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(AGENT_META).map(([name, meta], i) => (
              <div
                key={name}
                className={`card-3d ${i % 3 === 0 ? "tilt-a" : i % 3 === 1 ? "tilt-b" : "tilt-c"} flex items-center gap-3.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 shadow-[var(--shadow-panel)]`}
              >
                <span
                  className="pop-z flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border"
                  style={{
                    borderColor: `rgb(from ${meta.color} r g b / 0.4)`,
                    background: `linear-gradient(155deg, rgb(from ${meta.color} r g b / 0.18), rgb(from ${meta.color} r g b / 0.04) 60%, rgb(from var(--bg) r g b / 0.45))`,
                    boxShadow: "var(--shadow-node)",
                  }}
                >
                  <AbstractMark kind={meta.mark} size={20} color={meta.color} />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold">{name} Agent</span>
                  <span className="block text-[12px] text-[var(--dim)]">{meta.role}</span>
                </span>
                <span
                  className="font-telemetry ml-auto shrink-0 text-[10px] tracking-widest"
                  style={{ color: "var(--pass)" }}
                >
                  READY
                </span>
              </div>
            ))}
          </div>

          {/* ---- Recent activity ---- */}
          <h3 className="font-telemetry mt-8 text-[12px] font-semibold tracking-widest text-[var(--dim)]">
            RECENT ACTIVITY
          </h3>
          <div className="mt-2.5 divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-panel)]">
            {history.isPending && <p className="px-4 py-3.5 text-sm text-[var(--dim)]">Loading…</p>}
            {history.data && runsList.length === 0 && (
              <p className="px-4 py-3.5 text-sm text-[var(--dim)]">
                Nothing yet — start your first task and it will show up here.
              </p>
            )}
            {runsList.slice(0, 5).map((r) => (
              <button
                key={r.id}
                type="button"
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-2)]"
                onClick={() => openRun(r.id)}
                aria-label={`Open run ${r.id}: ${r.title ?? r.taskText}`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{
                    background:
                      r.status === "completed"
                        ? "var(--pass)"
                        : r.status === "failed"
                          ? "var(--fail)"
                          : "var(--accent)",
                  }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{r.title ?? r.taskText}</span>
                  <span className="font-telemetry block text-[11px] text-[var(--dim)]">
                    #{r.id} · {formatDate(r.createdAt)} · {r.status}
                    {r.retryCount > 0 ? ` · ${r.retryCount} retries` : ""}
                  </span>
                </span>
              </button>
            ))}
          </div>
          {runsList.length > 5 && (
            <button
              type="button"
              className="mt-3 rounded-full border border-[var(--border)] px-5 py-2 text-sm font-semibold transition-colors hover:bg-[var(--surface-2)]"
              onClick={() => goTo("tasks")}
            >
              See all tasks
            </button>
          )}
        </section>
        )}

        {/* ------------------------------ Composer ------------------------------ */}
        {view === "orchestra" && (
        <section
          className="hud-frame relative mt-8 rounded-[var(--radius)] border bg-[var(--surface)] p-5 shadow-[var(--shadow-pop)] sm:p-6"
          style={{ borderColor: dragOver ? "var(--accent-2)" : "var(--border)" }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!running) setDragOver(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file && !running) void onAttachFile(file);
          }}
        >
          {dragOver && (
            <div
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-[var(--radius)]"
              style={{
                background: "linear-gradient(150deg, rgb(from var(--accent-2) r g b / 0.2), rgb(from var(--accent) r g b / 0.14))",
                boxShadow: "inset 0 0 0 2px var(--accent-2), inset 0 0 60px rgb(from var(--accent-2) r g b / 0.25)",
              }}
              aria-hidden="true"
            >
              <p className="font-telemetry text-sm font-semibold tracking-[0.18em]" style={{ color: "var(--accent-2)" }}>
                DROP THE FILE — THE AGENTS WILL WORK FROM IT
              </p>
            </div>
          )}
          <div className="beam pointer-events-none absolute inset-x-6 top-0 h-[2px] rounded-full opacity-70" aria-hidden="true" />
          <p className="font-telemetry flex items-center gap-2 text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
            <span className="node-running h-1.5 w-1.5 rounded-full" style={{ background: "var(--accent-2)" }} aria-hidden="true" />
            READY TO ASSIST
          </p>
          <label htmlFor="task-input" className="mt-1.5 block text-xl font-extrabold tracking-tight sm:text-2xl">
            What can I help you accomplish?
          </label>
          <textarea
            id="task-input"
            {...FIELDS.planRun.taskText}
            rows={4}
            value={taskText}
            disabled={running}
            placeholder="e.g. Analyze a student performance dataset and prepare a short report with charts…"
            className="mt-3 w-full resize-y rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-3 text-[15px] leading-relaxed shadow-[inset_0_3px_12px_rgba(2,4,12,0.55)] outline-none transition-shadow placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
            onChange={(e) => {
              setTaskText(e.target.value);
              if (selectedExampleKey) {
                const ex = EXAMPLES.find((x) => x.key === selectedExampleKey);
                if (ex && e.target.value !== ex.taskText) setSelectedExampleKey(null);
              }
            }}
          />
          {taskError && (
            <p className="mt-1.5 flex items-center gap-1.5 text-[13px]" style={{ color: "var(--fail)" }}>
              <AlertTriangle size={14} /> {taskError}
            </p>
          )}

          {composerChatId != null && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-[12px] font-semibold" style={{ borderColor: "var(--accent-2)", background: "rgb(from var(--accent-2) r g b / 0.1)" }}>
                <AbstractMark kind="arcs" size={13} color="var(--accent-2)" />
                In chat: {chatsList.find((c) => c.id === composerChatId)?.title ?? `#${composerChatId}`} — this run will be kept in that conversation
                <button
                  type="button"
                  aria-label="Don't put this run in a chat"
                  className="flex h-5 w-5 items-center justify-center rounded-full transition-colors hover:bg-[var(--surface-3)]"
                  onClick={() => setComposerChatId(null)}
                >
                  <X size={12} />
                </button>
              </span>
            </div>
          )}

          {/* ---- Voice assistant bar: talk to Spark ---- */}
          <div className="mt-4 rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void toggleVoiceSession()}
                aria-pressed={voiceSession}
                aria-label={
                  voiceSession
                    ? listening || voiceThinking || speaking
                      ? "End voice conversation with Spark"
                      : "Listen again — voice conversation with Spark is on"
                    : "Talk to Spark — voice assistant"
                }
                className={`flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-bold transition-colors ${listening ? "node-live" : ""}`}
                style={{
                  background: voiceSession ? "var(--accent)" : "var(--surface-3)",
                  color: voiceSession ? "var(--on-accent)" : "var(--text)",
                  border: "1px solid var(--border)",
                }}
              >
                {listening ? <Square size={14} /> : <Mic size={15} />}
                {listening
                  ? "Listening… tap to end"
                  : voiceThinking
                    ? "Spark is thinking…"
                    : voiceSession
                      ? "Voice on — tap to talk again"
                      : "Talk to Spark"}
              </button>
              {synthesisSupported && speaking && (
                <button
                  type="button"
                  onClick={stopSpeaking}
                  aria-label="Stop speaking"
                  className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-[13px] font-semibold transition-colors hover:bg-[var(--surface-3)]"
                >
                  <Square size={13} /> Stop speaking
                </button>
              )}
              {synthesisSupported && (
                <button
                  type="button"
                  onClick={() => {
                    if (!voiceMuted) stopSpeaking();
                    setVoiceMuted(!voiceMuted);
                  }}
                  aria-pressed={voiceMuted}
                  aria-label={voiceMuted ? "Unmute the voice assistant" : "Mute the voice assistant"}
                  className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-[13px] font-semibold transition-colors hover:bg-[var(--surface-3)]"
                >
                  {voiceMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  {voiceMuted ? "Muted" : "Sound on"}
                </button>
              )}
              <span className="text-[12px] leading-snug text-[var(--dim)]" aria-live="polite">
                {listening
                  ? voiceHeard
                    ? `Hearing: “${voiceHeard}”`
                    : "Listening — say a task, ask a question, or say “go to Tasks”…"
                  : voiceThinking
                    ? "Spark is thinking…"
                    : (voiceNote ?? "Tap the mic and talk — Spark replies out loud, asks follow-ups, and can start tasks. The mic is only asked for when you tap.")}
              </span>
            </div>
            {voiceTurns.length > 0 && (
              <div className="mt-3 space-y-1.5 border-t border-[var(--border)] pt-2.5" aria-label="Voice conversation">
                {voiceTurns.slice(-4).map((t, i) => (
                  <p key={i} className="text-[13px] leading-relaxed">
                    <span className="font-telemetry mr-1.5 text-[10px] font-semibold tracking-widest" style={{ color: t.role === "user" ? "var(--dim)" : "var(--accent-2)" }}>
                      {t.role === "user" ? "YOU" : "SPARK"}
                    </span>
                    <span className={t.role === "user" ? "text-[var(--dim)]" : ""}>{t.text}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4" aria-label="Suggested prompts">
            {SUGGESTED_PROMPTS.map((s) => (
              <button
                key={s.label}
                type="button"
                disabled={running}
                onClick={() => {
                  setTaskText(s.task);
                  setSelectedExampleKey(null);
                  setTaskError(null);
                  document.getElementById("task-input")?.focus();
                }}
                className="lift-3d rounded-[14px] border border-[var(--border)] bg-[var(--surface-2)] p-3.5 text-left transition-colors hover:border-[var(--accent)] disabled:opacity-60"
              >
                <span className="flex items-center gap-2 text-[13px] font-bold">
                  <AbstractMark kind={s.mark} size={15} color="var(--accent-2)" />
                  {s.label}
                </span>
                <span className="mt-1 block text-[12px] leading-snug text-[var(--dim)]">{s.blurb}</span>
              </button>
            ))}
          </div>

          <div className="mt-5">
            <p className="font-telemetry text-[11px] font-semibold tracking-widest text-[var(--dim)]">
              REAL-WORLD EXAMPLES — TAP ONE TO LOAD ITS TASK &amp; READY-MADE DATASET, THEN RUN
            </p>
            <div className="stage mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {EXAMPLES.map((ex, idx) => {
                const active = selectedExampleKey === ex.key;
                return (
                  <button
                    key={ex.key}
                    type="button"
                    disabled={running}
                    onClick={() => applyExample(ex)}
                    aria-pressed={active}
                    className={`card-3d ${idx % 3 === 0 ? "tilt-a" : idx % 3 === 1 ? "tilt-b" : "tilt-c"} group relative flex items-center gap-3.5 overflow-hidden rounded-2xl border p-4 text-left disabled:opacity-60`}
                    style={{
                      borderColor: active ? "var(--accent-2)" : "var(--border)",
                      background: active
                        ? "linear-gradient(160deg, rgb(from var(--accent-2) r g b / 0.14), rgb(from var(--accent) r g b / 0.1) 55%, var(--surface-2))"
                        : "linear-gradient(160deg, var(--surface-2), var(--surface) 70%)",
                      boxShadow: active ? "var(--shadow-pop)" : "var(--shadow-panel)",
                    }}
                  >
                    <span className="font-telemetry pointer-events-none absolute -bottom-4 right-1 text-[52px] font-semibold text-white/[0.05]" aria-hidden="true">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span
                      className="pop-z flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border"
                      style={{
                        borderColor: active ? "var(--accent-2)" : "var(--border)",
                        background: "linear-gradient(155deg, rgb(from var(--data) r g b / 0.22), rgb(from var(--bg) r g b / 0.5))",
                        boxShadow: "var(--shadow-node)",
                      }}
                    >
                      <AbstractMark
                        kind={EXAMPLE_MARKS[ex.icon]}
                        size={21}
                        color={active ? "var(--accent-2)" : "var(--data)"}
                      />
                    </span>
                    <span className="relative min-w-0 flex-1">
                      <span className="block text-sm font-bold leading-snug">{ex.label}</span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-[var(--dim)]">{ex.blurb}</span>
                    </span>
                    {active && <Check size={17} className="relative shrink-0" style={{ color: "var(--accent-2)" }} />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-1.5 text-[13px] font-semibold transition-colors hover:bg-[var(--surface-2)]"
              aria-expanded={showContext}
              onClick={() => setShowContext((v) => !v)}
            >
              <ChevronDown size={14} className={showContext ? "rotate-180" : ""} />
              Context the agents may use
            </button>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-1.5 text-[13px] font-semibold transition-colors hover:bg-[var(--surface-2)]"
              onClick={() => fileInputRef.current?.click()}
              disabled={running || readingFile}
            >
              {readingFile ? (
                <Loader2 size={14} className="node-running" />
              ) : (
                <Plus size={14} />
              )}
              {readingFile ? "Reading file…" : "Attach files or notes"}
            </button>
            <span className="text-[12px] text-[var(--dim)]">
              CSV, Excel (.xlsx), PDF, Word (.docx), text files or an image — or drop a file anywhere on this panel
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.txt,.md,.json,.tsv,.pdf,.docx,image/*,text/csv,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              aria-label="Attach a file for the agents to use"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onAttachFile(file);
                e.target.value = "";
              }}
            />
            {(taskText || attachment) && !running && (
              <button
                type="button"
                className="px-2 py-1.5 text-[13px] font-semibold text-[var(--dim)]"
                onClick={clearComposer}
              >
                Clear
              </button>
            )}
          </div>

          {showContext && (
            <div className="mt-2">
              <label htmlFor="context-input" className="sr-only">
                Context the agents may use
              </label>
              <textarea
                id="context-input"
                {...FIELDS.planRun.contextText}
                rows={5}
                value={contextText}
                disabled={running}
                placeholder="Facts the team should work from — topics, budgets, constraints, preferences. The agents may only use numbers and facts that appear here or in their research."
                className="w-full resize-y rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-3 text-sm leading-relaxed outline-none transition-shadow placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
                onChange={(e) => setContextText(e.target.value)}
              />
            </div>
          )}

          {attachment != null && (
            <div className="mt-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <AttachmentKindIcon kind={attachment.kind} />
                <span className="text-sm font-semibold">{attachment.name}</span>
                <span className="font-telemetry text-[11px] text-[var(--dim)]">{attachment.sizeLabel}</span>
                <span className="font-telemetry text-[11px] text-[var(--dim)]">
                  {attachment.kind === "csv"
                    ? `${datasetRows} data rows — the Data Agent computes statistics from this file in code`
                    : attachment.summary}
                </span>
                <span className="ml-auto flex gap-1">
                  {attachment.kind === "csv" && attachment.textContent != null && (
                    <button
                      type="button"
                      className="flex items-center gap-1 px-2 py-1 text-[13px] font-semibold"
                      aria-label={`Download ${attachment.name} as a CSV file`}
                      onClick={() => {
                        const blob = new Blob([attachment.textContent ?? ""], { type: "text/csv" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = attachment.name.toLowerCase().endsWith(".csv")
                          ? attachment.name
                          : `${attachment.name.replace(/\.[^.]+$/, "")}.csv`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                    >
                      <Download size={13} /> CSV
                    </button>
                  )}
                  {attachment.kind === "csv" && (
                    <button
                      type="button"
                      className="px-2 py-1 text-[13px] font-semibold"
                      onClick={() => setEditingDataset((v) => !v)}
                      aria-expanded={editingDataset}
                    >
                      {editingDataset ? "Done" : "View / edit"}
                    </button>
                  )}
                  {attachment.kind !== "csv" && attachment.textContent != null && (
                    <button
                      type="button"
                      className="px-2 py-1 text-[13px] font-semibold"
                      onClick={() => setShowAttachmentText((v) => !v)}
                      aria-expanded={showAttachmentText}
                    >
                      {showAttachmentText ? "Hide text" : "Preview text"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="px-2 py-1 text-[13px] font-semibold"
                    style={{ color: "var(--fail)" }}
                    onClick={() => setAttachmentState(null, null)}
                  >
                    Remove
                  </button>
                </span>
              </div>
              {attachment.kind === "image" && attachmentPreviewUrl && (
                <img
                  src={attachmentPreviewUrl}
                  alt={`Attached image: ${attachment.name}`}
                  className="mt-2.5 max-h-56 rounded-[8px] border border-[var(--border)] object-contain"
                />
              )}
              {attachment.kind === "pdf" && attachmentPreviewUrl && (
                <div className="mt-2.5 overflow-hidden rounded-[8px] border border-[var(--border)]">
                  <PdfViewer src={attachmentPreviewUrl} ariaLabel={`Attached PDF: ${attachment.name}`} />
                </div>
              )}
              {editingDataset && attachment.kind === "csv" && (
                <textarea
                  aria-label="Dataset CSV content"
                  {...FIELDS.planRun.attachment.textContent}
                  rows={8}
                  value={attachment.textContent ?? ""}
                  disabled={running}
                  className="mt-2 w-full resize-y rounded-[8px] border border-[var(--border)] bg-[var(--code-bg)] px-3 py-2 font-telemetry text-[12px] leading-relaxed outline-none focus:border-[var(--accent)]"
                  onChange={(e) =>
                    setAttachment((prev) =>
                      prev ? { ...prev, textContent: e.target.value } : prev,
                    )
                  }
                />
              )}
              {showAttachmentText && attachment.textContent != null && (
                <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-[8px] border border-[var(--border)] bg-[var(--code-bg)] px-3 py-2 font-telemetry text-[12px] leading-relaxed text-[var(--code-text)]">
                  {attachment.textContent.slice(0, 4000)}
                  {attachment.textContent.length > 4000 ? "\n…" : ""}
                </pre>
              )}
            </div>
          )}
          {attachmentError && (
            <p className="mt-1.5 flex items-center gap-1.5 text-[13px]" style={{ color: "var(--fail)" }}>
              <AlertTriangle size={14} /> {attachmentError}
            </p>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-5">
            <button
              type="button"
              onClick={() => void startRun()}
              disabled={running}
              className="btn-3d flex items-center gap-2 rounded-full px-8 py-3.5 text-[16px] font-extrabold tracking-tight disabled:opacity-60"
              style={{ background: "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))", color: "var(--accent-ink)" }}
            >
              {running ? (
                <>
                  <Loader2 size={17} className="node-running" /> Agents are working…
                </>
              ) : (
                <>
                  <Play size={16} /> Start Task
                </>
              )}
            </button>
            <span className="text-[13px] text-[var(--dim)]">
              {running
                ? "Watch the pipeline below — each agent runs on the server and hands its output to the next."
                : "Five agents, one shared task state, validation between every hand-off."}
            </span>
          </div>
          {runError && (
            <p className="mt-4 flex items-start gap-2 rounded-[10px] border px-3.5 py-2.5 text-sm" style={{ borderColor: "var(--fail)", color: "var(--fail)" }}>
              <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {runError}
            </p>
          )}
        </section>
        )}

        {/* ------------------------------ Live run ------------------------------ */}
        {(view === "orchestra" || view === "workspace") && run && (
          <div className="rise-in mt-7 space-y-5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-depth text-2xl font-extrabold tracking-tight sm:text-3xl">Run #{run.id}</h2>
              <span
                className="font-telemetry text-[11px] font-semibold tracking-widest"
                style={{
                  color:
                    run.status === "completed"
                      ? "var(--pass)"
                      : run.status === "failed"
                        ? "var(--fail)"
                        : "var(--accent)",
                }}
              >
                {run.status.toUpperCase()}
              </span>
              <span className="flex items-center gap-1 text-[12px] text-[var(--dim)]">
                <Clock size={13} /> started {formatDate(run.createdAt)} {formatTime(run.createdAt)}
                {run.durationMs != null ? ` · took ${formatDuration(run.durationMs)}` : ""}
              </span>
            </div>
            <p className="max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{run.taskText}</p>

            {run.attachment && (
              <section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 shadow-[var(--shadow-panel)]">
                <div className="flex flex-wrap items-center gap-2">
                  <AttachmentKindIcon kind={run.attachment.kind} />
                  <span className="text-sm font-semibold">{run.attachment.name}</span>
                  <span className="font-telemetry text-[11px] tracking-wide text-[var(--dim)]">
                    ATTACHED {run.attachment.kind.toUpperCase()} · IN THE SHARED TASK STATE
                  </span>
                </div>
                {run.attachment.imageUrl && (
                  <img
                    src={run.attachment.imageUrl}
                    alt={`Attached image: ${run.attachment.name}`}
                    className="mt-3 max-h-64 rounded-[8px] border border-[var(--border)] object-contain"
                  />
                )}
                {run.attachment.pdfUrl && (
                  <div className="mt-3 overflow-hidden rounded-[8px] border border-[var(--border)]">
                    <PdfViewer src={run.attachment.pdfUrl} ariaLabel={`Attached PDF: ${run.attachment.name}`} />
                  </div>
                )}
                {run.attachment.kind === "image" && run.attachment.textPreview && (
                  <p className="mt-2.5 whitespace-pre-line text-[13px] leading-relaxed text-[var(--dim)]">
                    {run.attachment.textPreview}
                  </p>
                )}
                {run.attachment.kind === "csv" && run.attachment.textPreview && (
                  <pre className="mt-3 max-h-44 overflow-auto whitespace-pre rounded-[8px] border border-[var(--border)] bg-[var(--code-bg)] px-3 py-2 font-telemetry text-[11px] leading-relaxed text-[var(--code-text)]">
                    {run.attachment.textPreview.slice(0, 1500)}
                  </pre>
                )}
              </section>
            )}

            <PipelineRail run={run} />

            {run.status === "failed" && run.error && (
              <p className="flex items-start gap-2 rounded-[var(--radius)] border px-3 py-2.5 text-sm" style={{ borderColor: "var(--fail)", color: "var(--fail)" }}>
                <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {run.error}
              </p>
            )}

            {canResume && (
              <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 shadow-[var(--shadow-panel)]">
                <p className="min-w-0 flex-1 text-sm leading-relaxed text-[var(--dim)]">
                  This run didn't finish. Resume picks up from the last
                  completed step — steps that already passed are kept, not
                  re-done.
                </p>
                <button
                  type="button"
                  onClick={() => void resumeRun()}
                  className="btn-3d flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold"
                  style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  <RotateCcw size={14} /> Resume run
                </button>
              </div>
            )}

            {stuckInPlanning && (
              <p className="flex items-start gap-2 rounded-[var(--radius)] border px-3 py-2.5 text-sm" style={{ borderColor: "var(--accent)", color: "var(--accent)" }}>
                <AlertTriangle size={16} className="mt-0.5 shrink-0" /> This run
                stopped before the Manager finished planning, so there are no
                steps to resume. Delete it from the Tasks page and start a
                new run.
              </p>
            )}

            {run.final && <FinalPanel run={run} />}

            <div className="grid items-start gap-5 lg:grid-cols-[1fr_400px]">
              <div className="space-y-3.5">
                <h3 className="font-telemetry text-[12px] font-semibold tracking-widest text-[var(--dim)]">
                  AGENT STEPS — SHARED TASK STATE
                </h3>
                {run.steps.map((step, i) => (
                  <StepCard
                    key={step.id}
                    step={step}
                    live={running}
                    defaultOpen={i === lastPassedIdx || step.status === "failed"}
                  />
                ))}
              </div>
              <LogPanel run={run} />
            </div>
          </div>
        )}

        {view === "workspace" && !run && !running && (
          <section className="mt-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-panel)] sm:p-6">
            <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
              MY WORKSPACE
            </p>
            <h2 className="mt-1.5 text-2xl font-extrabold tracking-tight">{settings.name}</h2>
            <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-[var(--dim)]">
              This is where one run lives while you work on it — its live pipeline, every
              agent step, the hand-off log and the final report. Open a run to bring it here.
            </p>
            {runsList.length > 0 ? (
              <div className="mt-4 divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)]">
                {runsList.slice(0, 6).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className="flex w-full items-center gap-3 bg-[var(--surface-2)] px-4 py-3 text-left transition-colors hover:bg-[var(--surface-3)]"
                    onClick={() => openRun(r.id)}
                    aria-label={`Open run ${r.id} in the workspace: ${r.title ?? r.taskText}`}
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        background:
                          r.status === "completed"
                            ? "var(--pass)"
                            : r.status === "failed"
                              ? "var(--fail)"
                              : "var(--accent)",
                      }}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{r.title ?? r.taskText}</span>
                      <span className="font-telemetry block text-[11px] text-[var(--dim)]">
                        #{r.id} · {formatDate(r.createdAt)} · {r.status}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-sm text-[var(--dim)]">No runs yet.</p>
            )}
            <button
              type="button"
              onClick={newTask}
              className="btn-3d mt-5 flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold"
              style={{
                background: "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
                color: "var(--accent-ink)",
              }}
            >
              <Plus size={15} /> New Task
            </button>
          </section>
        )}

        {view === "orchestra" && activeRunId == null && !running && (
          <div className="relative mt-8 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] shadow-[var(--shadow-panel)]">
            <HeroArt3D className="hero-img-crisp hero-art-3d absolute inset-0 h-full w-full opacity-40" />
            <div className="absolute inset-0" style={{ background: "linear-gradient(180deg, rgb(from var(--bg) r g b / 0.55), rgb(from var(--bg) r g b / 0.88))" }} aria-hidden="true" />
            <div className="relative px-4 py-9 text-center">
              <span className="flex justify-center">
                <span className="spin-slower inline-flex">
                  <AbstractMark kind="orbit" size={30} color="var(--accent-2)" />
                </span>
              </span>
              <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[var(--dim)]">
                No run selected. Pick an example above — or write your own task — and hit{" "}
                <strong className="text-[var(--text)]">Start Task</strong> to watch the agents work,
                or open one of your past runs below.
              </p>
            </div>
          </div>
        )}

        {(view === "orchestra" || view === "workspace" || view === "conversations") && activeRunId != null && !run && runQuery.isPending && (
          <div className="mt-7 flex items-center justify-center gap-2 rounded-[var(--radius)] border border-dashed border-[var(--border)] px-4 py-8 text-sm text-[var(--dim)]">
            <Loader2 size={16} className="node-running" /> Loading run #{activeRunId}…
          </div>
        )}

        {(view === "orchestra" || view === "workspace" || view === "conversations") && activeRunId != null && !run && runQuery.isError && (
          <div className="mt-7 rounded-[var(--radius)] border px-4 py-6 text-center" style={{ borderColor: "var(--fail)" }}>
            <p className="text-sm" style={{ color: "var(--fail)" }}>
              Run #{activeRunId} could not be loaded — it may have been deleted.
            </p>
            <button
              type="button"
              className="mt-3 rounded-full border border-[var(--border)] px-5 py-2 text-sm font-semibold transition-colors hover:bg-[var(--surface-2)]"
              onClick={() => setActiveRunId(null)}
            >
              Back to the task composer
            </button>
          </div>
        )}

        {/* ------------------------------ Tasks ------------------------------ */}
        {view === "tasks" && (
        <section>
          <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
            PLATFORM › TASKS
          </p>
          <h2 className="text-depth mt-1.5 text-3xl font-extrabold tracking-tight">All tasks</h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-[var(--dim)]">
            Every orchestration run, newest first. Open one to see its pipeline, steps and
            final report in the Workspace, or delete it for good.
          </p>
          <div className="mt-5 grid grid-cols-3 gap-3" aria-label="Task counters">
            {[
              { label: "COMPLETED", value: taskCounts.completed, color: "var(--pass)" },
              { label: "RUNNING", value: taskCounts.running, color: "var(--accent-2)" },
              { label: "FAILED", value: taskCounts.failed, color: "var(--fail)" },
            ].map((c) => (
              <div
                key={c.label}
                className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 shadow-[var(--shadow-panel)]"
              >
                <p className="font-telemetry text-[10px] font-semibold tracking-widest text-[var(--dim)]">{c.label}</p>
                <p className="mt-1 text-2xl font-extrabold tracking-tight" style={{ color: c.color }}>
                  {String(c.value).padStart(2, "0")}
                </p>
              </div>
            ))}
          </div>
          <div className="relative mt-4 max-w-md">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" aria-hidden="true" />
            <input
              type="text"
              value={taskFilter}
              onChange={(e) => setTaskFilter(e.target.value)}
              placeholder="Search tasks…"
              aria-label="Search tasks"
              className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] py-2.5 pl-10 pr-4 text-sm outline-none transition-shadow placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="Filter tasks by status">
            {(
              [
                { key: "all", label: "All", count: runsList.length },
                { key: "progress", label: "In Progress", count: taskCounts.running },
                { key: "completed", label: "Completed", count: taskCounts.completed },
                { key: "attention", label: "Needs Attention", count: taskCounts.failed },
              ] as { key: typeof taskStatus; label: string; count: number }[]
            ).map((f) => {
              const active = taskStatus === f.key;
              return (
                <button
                  key={f.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTaskStatus(f.key)}
                  className="flex items-center gap-2 rounded-full border px-4 py-2 text-[13px] font-semibold transition-colors"
                  style={{
                    borderColor: active ? "var(--accent-2)" : "var(--border)",
                    background: active ? "rgb(from var(--accent) r g b / 0.16)" : "var(--surface)",
                    color: active ? "var(--text)" : "var(--dim)",
                  }}
                >
                  {f.label}
                  <span className="font-telemetry text-[10px]">{f.count}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-panel)]">
            {history.isPending && <p className="px-4 py-3.5 text-sm text-[var(--dim)]">Loading…</p>}
            {history.data && history.data.runs.length === 0 && (
              <p className="px-4 py-3.5 text-sm text-[var(--dim)]">No runs yet — your finished orchestrations will be kept here.</p>
            )}
            {history.data && history.data.runs.length > 0 && filteredRuns.length === 0 && (
              <p className="px-4 py-3.5 text-sm text-[var(--dim)]">
                No tasks match the current search and filter — try “All” or a different search.
              </p>
            )}
            {filteredRuns.map((r: RunSummary) => (
              <div key={r.id} className="flex items-center gap-3 px-4 py-3 transition-all hover:translate-x-1 hover:bg-[var(--surface-2)]">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{
                    background:
                      r.status === "completed"
                        ? "var(--pass)"
                        : r.status === "failed"
                          ? "var(--fail)"
                          : "var(--accent)",
                  }}
                  aria-label={`status ${r.status}`}
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => openRun(r.id)}
                  aria-label={`Open run ${r.id}: ${r.title ?? r.taskText}`}
                >
                  <span className="block truncate text-sm font-semibold">
                    {r.title ?? r.taskText}
                  </span>
                  <span className="font-telemetry block text-[11px] text-[var(--dim)]">
                    #{r.id} · {formatDate(r.createdAt)} · {formatDuration(r.durationMs)}
                    {r.status === "failed"
                      ? " · failed"
                      : r.status === "completed"
                        ? ""
                        : " · unfinished"}
                    {r.retryCount > 0 ? ` · ${r.retryCount} retries` : ""}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Delete run ${r.id}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
                  onClick={() => deleteMut.mutate({ runId: r.id })}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        </section>
        )}

        {/* ------------------------------ Conversations ------------------------------ */}
        {view === "conversations" && (
        <section>
          <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
            PLATFORM › CONVERSATIONS
          </p>
          <h2 className="text-depth mt-1.5 text-3xl font-extrabold tracking-tight">Agent conversations</h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-[var(--dim)]">
            Start a chat, run tasks inside it, and read the agents' hand-off logs —
            assignments, validation verdicts and retries, in order.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => createChatMut.mutate()}
              disabled={createChatMut.isPending}
              className="btn-3d flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold disabled:opacity-60"
              style={{
                background: "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
                color: "var(--accent-ink)",
              }}
            >
              <Plus size={15} /> {createChatMut.isPending ? "Creating…" : "New Chat"}
            </button>
            <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
              <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" aria-hidden="true" />
              <input
                type="text"
                value={chatSearch}
                onChange={(e) => setChatSearch(e.target.value)}
                placeholder="Search conversations…"
                aria-label="Search conversations"
                className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] py-2.5 pl-10 pr-4 text-sm outline-none transition-shadow placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
              />
            </div>
          </div>
          {chatError && (
            <p className="mt-2 flex items-center gap-1.5 text-[13px]" style={{ color: "var(--fail)" }}>
              <AlertTriangle size={14} /> {chatError}
            </p>
          )}
          {chatsQuery.isPending ? (
            <p className="mt-4 text-sm text-[var(--dim)]">Loading chats…</p>
          ) : filteredChats.length === 0 ? (
            <p className="mt-4 text-sm text-[var(--dim)]">
              {chatsList.length === 0
                ? "No chats yet — tap New Chat to start a conversation, then run tasks inside it."
                : `No chats match “${chatSearch}”.`}
            </p>
          ) : (
            <div className="mt-4 divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-panel)]">
              {filteredChats.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--surface-2)]"
                  style={{ background: selectedChatId === c.id ? "rgb(from var(--accent) r g b / 0.1)" : undefined }}
                >
                  <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border"
                    style={{ borderColor: "rgb(from var(--accent-2) r g b / 0.4)", background: "rgb(from var(--accent-2) r g b / 0.08)" }}
                    aria-hidden="true"
                  >
                    <AbstractMark kind="arcs" size={15} color="var(--accent-2)" />
                  </span>
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => setSelectedChatId(c.id)}
                    aria-pressed={selectedChatId === c.id}
                    aria-label={`Open chat: ${c.title}`}
                  >
                    <span className="block truncate text-sm font-semibold">{c.title}</span>
                    <span className="font-telemetry block text-[11px] text-[var(--dim)]">
                      {formatDate(c.createdAt)} · {c.runCount} run{c.runCount === 1 ? "" : "s"} in this chat
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete chat: ${c.title}`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-colors hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
                    onClick={() => deleteChatMut.mutate(c.id)}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {selectedChat && (
            <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-panel)] sm:p-5">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-lg font-extrabold tracking-tight">{selectedChat.title}</h3>
                  <p className="font-telemetry text-[11px] text-[var(--dim)]">
                    Started {formatDate(selectedChat.createdAt)} · {chatRuns.length} run{chatRuns.length === 1 ? "" : "s"}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-3d flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold"
                  style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                  onClick={() => {
                    setComposerChatId(selectedChat.id);
                    goTo("orchestra");
                    setTimeout(() => document.getElementById("task-input")?.focus(), 80);
                  }}
                >
                  <Plus size={14} /> Start a task in this chat
                </button>
              </div>
              {chatRuns.length === 0 ? (
                <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
                  No tasks in this chat yet — start one above and its full agent
                  conversation will be kept here.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-[var(--border)] overflow-hidden rounded-[10px] border border-[var(--border)]">
                  {chatRuns.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className="flex w-full items-center gap-3 bg-[var(--surface-2)] px-4 py-3 text-left transition-colors hover:bg-[var(--surface-3)]"
                      onClick={() => openRun(r.id, "conversations")}
                      aria-label={`Read the agent conversation of run ${r.id}: ${r.title ?? r.taskText}`}
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{
                          background:
                            r.status === "completed"
                              ? "var(--pass)"
                              : r.status === "failed"
                                ? "var(--fail)"
                                : "var(--accent)",
                        }}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{r.title ?? r.taskText}</span>
                        <span className="font-telemetry block text-[11px] text-[var(--dim)]">
                          #{r.id} · {formatDate(r.createdAt)} · {r.status}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <h3 className="font-telemetry mt-8 text-[12px] font-semibold tracking-widest text-[var(--dim)]">
            AGENT HAND-OFF LOGS
          </h3>
          <p className="mt-1 text-sm text-[var(--dim)]">
            Every run is a conversation between the agents — pick one to read it in full.
          </p>
          {runsList.length === 0 ? (
            <p className="mt-5 rounded-[var(--radius)] border border-dashed border-[var(--border)] px-4 py-6 text-sm text-[var(--dim)]">
              No conversations yet — start a task and the agents' hand-off log will appear here.
            </p>
          ) : (
            <>
              <div className="mt-4 flex flex-wrap gap-2" aria-label="Choose a run">
                {filteredLogRuns.slice(0, 10).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => openRun(r.id, "conversations")}
                    aria-pressed={activeRunId === r.id}
                    className="max-w-[240px] truncate rounded-full border px-4 py-2 text-[13px] font-semibold transition-colors"
                    style={{
                      borderColor: activeRunId === r.id ? "var(--accent-2)" : "var(--border)",
                      background: activeRunId === r.id ? "rgb(from var(--accent-2) r g b / 0.1)" : "var(--surface)",
                    }}
                  >
                    #{r.id} · {r.title ?? r.taskText}
                  </button>
                ))}
              </div>
              {run ? (
                <div className="mt-5 space-y-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="min-w-0 flex-1 text-sm leading-relaxed text-[var(--dim)]">{run.taskText}</p>
                    <button
                      type="button"
                      className="shrink-0 rounded-full border border-[var(--border)] px-4 py-2 text-[13px] font-semibold transition-colors hover:bg-[var(--surface-2)]"
                      onClick={() => goTo("workspace")}
                    >
                      Open in Workspace
                    </button>
                  </div>
                  <LogPanel run={run} />
                </div>
              ) : (
                <p className="mt-5 text-sm text-[var(--dim)]">Pick a run above to read its conversation.</p>
              )}
            </>
          )}
        </section>
        )}

        {/* ------------------------------ Settings ------------------------------ */}
        {view === "settings" && (
        <section className="space-y-5">
          <div>
            <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
              SYSTEM › SETTINGS
            </p>
            <h2 className="text-depth mt-1.5 text-3xl font-extrabold tracking-tight">Settings</h2>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-[var(--dim)]">
              Your account, your workspace look, and your data. Preferences are saved on
              this device and apply immediately.
            </p>
          </div>

          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-panel)]">
            <h3 className="font-telemetry text-[12px] font-semibold tracking-widest text-[var(--dim)]">GENERAL</h3>
            <label htmlFor="settings-your-name" className="mt-4 block text-sm font-bold">
              Your name
            </label>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <input
                id="settings-your-name"
                type="text"
                {...FIELDS.updateAccountName.name}
                autoComplete="name"
                value={yourName}
                onChange={(e) => {
                  setYourName(e.target.value);
                  setYourNameMsg(null);
                }}
                placeholder="Enter your name"
                className="w-full max-w-md flex-1 rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm outline-none transition-shadow placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={saveYourName}
                disabled={updateNameMut.isPending}
                className="btn-3d rounded-full px-5 py-2.5 text-sm font-bold disabled:opacity-60"
                style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
              >
                {updateNameMut.isPending ? "Saving…" : "Save Changes"}
              </button>
            </div>
            {yourNameMsg && <p className="mt-2 text-[13px] text-[var(--dim)]">{yourNameMsg}</p>}
            <p className="mt-1.5 text-[12px] text-[var(--dim)]">
              {profile
                ? `Shown on your account — ${profile.identifier}.`
                : "Sign in to save your name to your account — until then it's kept on this device."}
            </p>
            <label htmlFor="workspace-name" className="mt-5 block text-sm font-bold">
              Workspace name
            </label>
            <input
              id="workspace-name"
              type="text"
              maxLength={40}
              value={settings.name}
              onChange={(e) => setSettings((s) => ({ ...s, name: e.target.value }))}
              className="mt-1.5 w-full max-w-md rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm outline-none transition-shadow focus:border-[var(--accent)]"
            />
            <p className="mt-1.5 text-[12px] text-[var(--dim)]">Shown in the sidebar and on the Overview page.</p>
          </div>

          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-panel)]">
            <h3 className="font-telemetry text-[12px] font-semibold tracking-widest text-[var(--dim)]">NOTIFICATIONS</h3>
            <div className="mt-2 divide-y divide-[var(--border)]">
              <SettingsSwitch
                label="Task updates"
                description="When a run finishes, fails, or needs a resume."
                checked={settings.notifyTaskUpdates}
                onToggle={() => setSettings((s) => ({ ...s, notifyTaskUpdates: !s.notifyTaskUpdates }))}
              />
              <SettingsSwitch
                label="Product updates"
                description="New agents, examples and features in the orchestra."
                checked={settings.notifyProductUpdates}
                onToggle={() => setSettings((s) => ({ ...s, notifyProductUpdates: !s.notifyProductUpdates }))}
              />
              <SettingsSwitch
                label="Marketing emails"
                description="Occasional news and offers — off unless you turn it on."
                checked={settings.notifyMarketing}
                onToggle={() => setSettings((s) => ({ ...s, notifyMarketing: !s.notifyMarketing }))}
              />
            </div>
            <p className="mt-2 text-[12px] text-[var(--dim)]">
              Preferences are saved on this device and apply to this workspace.
            </p>
          </div>

          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-panel)]">
            <h3 className="font-telemetry text-[12px] font-semibold tracking-widest text-[var(--dim)]">ACCOUNT</h3>
            {profile ? (
              <div className="mt-3.5 flex flex-wrap items-center gap-3.5">
                <span
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[15px] font-extrabold"
                  style={{
                    background: "linear-gradient(155deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
                    color: "var(--accent-ink)",
                    boxShadow: "var(--shadow-node)",
                  }}
                  aria-hidden="true"
                >
                  {(profile.name ?? profile.identifier).split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("")}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-bold">{profile.name ?? profile.identifier}</span>
                  <span className="block truncate text-sm text-[var(--dim)]">
                    {profile.name ? `${profile.identifier} · ` : ""}signed in with a one-time code — this login is saved for next time
                  </span>
                </span>
                <button
                  type="button"
                  onClick={signOut}
                  className="flex items-center gap-2 rounded-full border border-[var(--border)] px-5 py-2.5 text-sm font-semibold transition-colors hover:bg-[var(--surface-2)]"
                >
                  <LogOut size={14} /> Sign out
                </button>
              </div>
            ) : (
              <div className="mt-3.5 flex flex-wrap items-center gap-3">
                <p className="min-w-0 flex-1 text-sm leading-relaxed text-[var(--dim)]">
                  You're not logged in. Log in with your name and email address and
                  the verification code sent to that email — the login is saved so
                  you go straight in on your next visit.
                </p>
                <button
                  type="button"
                  onClick={() => openAuth()}
                  className="btn-3d rounded-full px-5 py-2.5 text-sm font-bold"
                  style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  Log in
                </button>
              </div>
            )}
          </div>

          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-panel)]">
            <h3 className="font-telemetry text-[12px] font-semibold tracking-widest text-[var(--dim)]">APPEARANCE &amp; VOICE</h3>
            <p className="mt-4 text-sm font-bold">Theme</p>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Theme">
              {THEME_KEYS.map((key) => {
                const t = THEMES[key];
                const active = settings.shade === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setSettings((s) => ({ ...s, shade: key }))}
                    className="flex items-center gap-2 rounded-full border px-4 py-2 text-[13px] font-semibold transition-colors"
                    style={{
                      borderColor: active ? "var(--accent-2)" : "var(--border)",
                      background: active ? "color-mix(in srgb, var(--accent-2) 10%, transparent)" : "var(--surface-2)",
                    }}
                  >
                    <span className="flex -space-x-1.5" aria-hidden="true">
                      <span className="h-3.5 w-3.5 rounded-full border border-black/40" style={{ background: t.tokens["--bg"] }} />
                      <span className="h-3.5 w-3.5 rounded-full border border-black/40" style={{ background: t.tokens["--accent"] }} />
                      <span className="h-3.5 w-3.5 rounded-full border border-black/40" style={{ background: t.tokens["--accent-2"] }} />
                    </span>
                    {t.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[13px] text-[var(--dim)]">
              Amber Dark with a green accent is the site default everyone starts on. Any theme applies to the whole app at once — background, panels, buttons, charts and glows — and your choice is saved on this device.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1 text-sm">
                <span className="font-bold">Reduce motion</span>
                <span className="block text-[13px] text-[var(--dim)]">Stops the floating, tilting and scanning animations across the deck.</span>
              </p>
              <button
                type="button"
                role="switch"
                aria-checked={settings.reduceMotion}
                aria-label="Reduce motion"
                onClick={() => setSettings((s) => ({ ...s, reduceMotion: !s.reduceMotion }))}
                className="relative h-7 w-12 shrink-0 rounded-full border border-[var(--border)] transition-colors"
                style={{ background: settings.reduceMotion ? "var(--accent)" : "var(--surface-3)" }}
              >
                <span
                  className="absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-white shadow transition-all"
                  style={{ left: settings.reduceMotion ? "24px" : "3px" }}
                  aria-hidden="true"
                />
              </button>
            </div>
            <div className="mt-2 border-t border-[var(--border)] pt-2">
              <SettingsSwitch
                label="Read reports aloud"
                description="When a run finishes, Spark reads the final report summary out loud."
                checked={settings.voiceReadReports}
                onToggle={() => setSettings((s) => ({ ...s, voiceReadReports: !s.voiceReadReports }))}
              />
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--dim)]">
              {recognitionSupported
                ? "Talk to Spark from the Orchestra page or the mic button: dictate a task, ask a question, or say “start task” / “go to Tasks”. Spark replies out loud, explains what it's doing, and asks a follow-up when something is unclear. The microphone is only asked for when you tap the mic."
                : "Voice isn't supported in this browser view, so Talk to Spark can't listen here — the voice assistant is voice-only. Open this page in Chrome or Edge on desktop or Android to use it."}
              {voiceMuted ? " The voice assistant is currently muted (unmute it on the Orchestra page)." : ""}
            </p>
          </div>

          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-panel)]">
            <h3 className="font-telemetry text-[12px] font-semibold tracking-widest text-[var(--dim)]">YOUR DATA</h3>
            <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
              {runsList.length} run{runsList.length === 1 ? "" : "s"} on record ·{" "}
              {runsList.filter((r) => r.status === "completed").length} completed ·{" "}
              {runsList.reduce((a, r) => a + r.retryCount, 0)} validation retries.
            </p>
            <div className="mt-3.5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={runsList.length === 0}
                onClick={() => {
                  if (!confirmWipe) {
                    setConfirmWipe(true);
                    return;
                  }
                  for (const r of runsList) deleteMut.mutate({ runId: r.id });
                  setConfirmWipe(false);
                }}
                className="rounded-full border px-5 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50"
                style={{
                  borderColor: "var(--fail)",
                  color: "var(--fail)",
                  background: confirmWipe ? "rgba(242,131,138,0.1)" : "transparent",
                }}
              >
                {confirmWipe ? "Tap again to delete all runs" : "Delete all runs"}
              </button>
              {confirmWipe && (
                <button
                  type="button"
                  className="px-2 py-2 text-sm font-semibold text-[var(--dim)]"
                  onClick={() => setConfirmWipe(false)}
                >
                  Cancel
                </button>
              )}
              <span className="text-[12px] text-[var(--dim)]">Deleting is permanent — reports, steps and logs go with the run.</span>
            </div>
          </div>

          <div
            className="rounded-[var(--radius)] border bg-[var(--surface)] p-5 shadow-[var(--shadow-panel)]"
            style={{ borderColor: "var(--fail)" }}
          >
            <h3 className="font-telemetry text-[12px] font-semibold tracking-widest" style={{ color: "var(--fail)" }}>
              DANGER ZONE
            </h3>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-[var(--dim)]">
              <strong className="text-[var(--text)]">Delete workspace.</strong> Permanently
              deletes every run — reports, steps, message logs and attachments — and every
              conversation, and resets the workspace name and notification preferences.
              Your account and sign-in are kept. This cannot be undone.
            </p>
            <div className="mt-3.5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={wipeMut.isPending}
                onClick={() => {
                  if (!confirmDeleteWorkspace) {
                    setConfirmDeleteWorkspace(true);
                    setWorkspaceDeletedMsg(null);
                    return;
                  }
                  wipeMut.mutate();
                }}
                className="rounded-full border px-5 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50"
                style={{
                  borderColor: "var(--fail)",
                  color: "var(--fail)",
                  background: confirmDeleteWorkspace ? "rgba(242,131,138,0.1)" : "transparent",
                }}
              >
                {wipeMut.isPending
                  ? "Deleting…"
                  : confirmDeleteWorkspace
                    ? "Tap again to delete the workspace"
                    : "Delete workspace"}
              </button>
              {confirmDeleteWorkspace && !wipeMut.isPending && (
                <button
                  type="button"
                  className="px-2 py-2 text-sm font-semibold text-[var(--dim)]"
                  onClick={() => setConfirmDeleteWorkspace(false)}
                >
                  Cancel
                </button>
              )}
            </div>
            {workspaceDeletedMsg && (
              <p className="mt-2.5 text-[13px] text-[var(--dim)]">{workspaceDeletedMsg}</p>
            )}
          </div>
        </section>
        )}

        {/* ------------------------------ Help & FAQ ------------------------------ */}
        {view === "help" && (
        <section className="max-w-3xl">
          <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
            SUPPORT › HELP & FAQ
          </p>
          <h2 className="text-depth mt-1.5 text-3xl font-extrabold tracking-tight">Help & FAQ</h2>
          <h3 className="mt-6 text-lg font-bold tracking-tight">Getting a run done</h3>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--dim)]">
            <li>On the Orchestra page, tap a suggested prompt or a use case — or type your own task.</li>
            <li>Add context the agents may use, and attach a file if the task needs one — click Attach or drag and drop it onto the composer (CSV, Excel, PDF, Word, text or an image).</li>
            <li>Tap <strong className="text-[var(--text)]">Start Task</strong> and watch the pipeline — a full run usually takes about 2–3 minutes.</li>
            <li>Read the combined report in the Workspace, or download it as a Markdown file.</li>
          </ol>
          <h3 className="mt-6 text-lg font-bold tracking-tight">Handy shortcuts</h3>
          <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-[var(--dim)]">
            <li><strong className="text-[var(--text)]">⌘K / Ctrl+K</strong> — open search: jump to any page, use case or past run.</li>
            <li><strong className="text-[var(--text)]">Esc</strong> — close search or the menu.</li>
            <li><strong className="text-[var(--text)]">Resume run</strong> — an interrupted run picks up from its last passed step; finished steps are never re-done.</li>
            <li><strong className="text-[var(--text)]">Talk to Spark</strong> — tap the mic (bottom right, or in the composer) and just talk: dictate a task, ask a question, or say “start task”, “go to Tasks”, “read the report”. Spark answers out loud like in chat, explains what it's doing, and asks a short follow-up when something is unclear — after it asks, the mic opens again so you can simply answer. Say “stop speaking” or tap Stop to silence it, and “end conversation” to switch voice off. The microphone is only ever asked for when you tap the mic; if the mic is blocked or unavailable — common inside an app's built-in browser, which may never have been given mic access — the voice panel says so plainly. Talk to Spark is voice-only, so allow microphone access for the site or open the page in Chrome or Edge, then tap Talk to Spark again.</li>
          </ul>
          <h3 className="mt-7 text-lg font-bold tracking-tight">Frequently asked questions</h3>
          <div className="mt-3 space-y-2.5">
            {[
              {
                q: "What kinds of tasks can the orchestra do?",
                a: "Almost any knowledge task: research briefings, dataset analysis with real computed statistics, plans and schedules, budgets with break-even maths, content calendars, study plans — anything that benefits from research, numbers, code and a written report working together.",
              },
              {
                q: "Do the agents really search the web?",
                a: "Yes. For tasks that need outside facts, the Research agent runs live web searches and may only cite sources it actually found — its sources are listed in the final report. If search fails, the run says so instead of inventing citations.",
              },
              {
                q: "Which files can I attach?",
                a: "CSV datasets and Excel .xlsx spreadsheets (the first sheet becomes a dataset the Data Agent computes statistics from), other text files (read directly), PDFs and Word .docx documents (their text is extracted), and images (the Manager studies the image and describes it for the other agents). Click Attach, or drag and drop the file onto the composer. Every example's built-in dataset can be downloaded as a CSV, viewed and edited before running.",
              },
              {
                q: "A run stopped halfway. What do I do?",
                a: "Open it from Tasks or Recent Chats and tap Resume run. Steps that already passed are kept; the run continues from the first unfinished step, and a step that failed gets one fresh attempt — if Gemini AI is still unavailable it completes with the local fallback instead, so the run still finishes with a real report.",
              },
              {
                q: "Where do my runs and files live?",
                a: "Runs, steps, message logs and attachments are stored in this workspace's own database inside Muse. Your account (name plus email address) is stored in the same database so you can sign back in with an emailed verification code; your session token and settings stay in this browser. You can delete any run — or all of them — from the Tasks page or Settings.",
              },
              {
                q: "How do I sign in or create an account?",
                a: "The login pops up when you open the site. Enter your name and your email address — a 6-digit verification code is sent privately to that email inbox, addressed to the exact address you entered and sent by the server's email provider (Resend). The log-in box shows the delivery happening and only says “delivered” once a send is confirmed; if the email can't be sent, it tells you why. Enter the code from your mail and you're in; the account is saved, so the same email logs you in on any later visit, and a saved login takes you straight in without the pop-up. There is no phone number and no password, and the code is never shown on this screen. If a code genuinely can't be delivered, the box says why instead of pretending — and offers “Continue without signing in”, since everything in the app works without an account.",
              },
              {
                q: "Can I trust the numbers in a report?",
                a: "Dataset statistics are computed in code from your actual file, not guessed by a model, and Validation cross-checks each agent's output against the plan's success criteria. Still, treat reports as a strong first draft: check anything important before acting on it.",
              },
            ].map((f) => (
              <details key={f.q} className="group rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 shadow-[var(--shadow-panel)]">
                <summary className="cursor-pointer list-none text-sm font-bold marker:hidden [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center justify-between gap-3">
                    {f.q}
                    <ChevronDown size={15} className="shrink-0 text-[var(--dim)] transition-transform group-open:rotate-180" />
                  </span>
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{f.a}</p>
              </details>
            ))}
          </div>
          <p className="mt-6 text-sm text-[var(--dim)]">
            Still stuck? Head to the{" "}
            <button type="button" className="font-semibold underline decoration-dotted underline-offset-2" style={{ color: "var(--data)" }} onClick={() => goTo("contact")}>
              Contact page
            </button>{" "}
            and send a message.
          </p>
        </section>
        )}

        {/* ------------------------------ About ------------------------------ */}
        {view === "about" && (
        <section className="max-w-3xl">
          <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
            SUPPORT › ABOUT
          </p>
          <h2 className="text-depth mt-1.5 text-3xl font-extrabold tracking-tight">About the Orchestra</h2>
          <p className="mt-3 text-[15px] leading-relaxed text-[var(--dim)]">
            The Multi-Agent Orchestra is a control panel for a small team of AI agents that
            work like a studio crew: one task comes in, specialists do their parts in
            sequence, and one finished piece of work comes out.
          </p>
          <div className="mt-5 space-y-3">
            {Object.entries(AGENT_META).map(([name, meta]) => (
              <div key={name} className="flex items-center gap-3.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 shadow-[var(--shadow-panel)]">
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
                  style={{ borderColor: `rgb(from ${meta.color} r g b / 0.4)`, background: `linear-gradient(155deg, rgb(from ${meta.color} r g b / 0.18), rgb(from ${meta.color} r g b / 0.04) 60%, rgb(from var(--bg) r g b / 0.45))` }}
                >
                  <AbstractMark kind={meta.mark} size={18} color={meta.color} />
                </span>
                <p className="text-sm leading-relaxed">
                  <strong>{name}</strong>
                  <span className="text-[var(--dim)]"> — {meta.role}. </span>
                  <span className="text-[var(--dim)]">
                    {name === "Manager" && "Breaks your task into subtasks, assigns them, and combines the accepted outputs into the final report."}
                    {name === "Research" && "Searches the web and gathers grounded facts, citing only sources it actually found."}
                    {name === "Data" && "Computes real statistics from datasets in code and structures figures, tables and charts."}
                    {name === "Coding" && "Writes the scripts and calculators the task needs, built from the earlier agents' outputs."}
                    {name === "Analysis" && "Interprets the results, draws the insights and recommends concrete next actions."}
                    {name === "Validation" && "Checks every hand-off against the Manager's success criteria; failures are sent back with the correction and retried."}
                  </span>
                </p>
              </div>
            ))}
          </div>
          <p className="mt-5 text-sm leading-relaxed text-[var(--dim)]">
            All six agents read and write one shared task state, so each step builds on the
            last one's accepted output — never on a guess. Every hand-off is logged, and you
            can read the whole conversation on the Conversations page.
          </p>
        </section>
        )}

        {/* ------------------------------ Contact ------------------------------ */}
        {view === "contact" && (
        <section className="max-w-2xl">
          <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
            SUPPORT › CONTACT
          </p>
          <h2 className="text-depth mt-1.5 text-3xl font-extrabold tracking-tight">Contact</h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            Questions, feedback or a run that misbehaved — write it here. The button opens
            your own email app with the message ready to send, so nothing is sent until you
            press send there.
          </p>
          <div className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-panel)]">
            <label htmlFor="contact-name" className="block text-sm font-bold">Your name</label>
            <input
              id="contact-name"
              type="text"
              maxLength={80}
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              className="mt-1.5 w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm outline-none transition-shadow focus:border-[var(--accent)]"
            />
            <label htmlFor="contact-email" className="mt-4 block text-sm font-bold">Your email</label>
            <input
              id="contact-email"
              type="email"
              maxLength={120}
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="So a reply can reach you"
              className="mt-1.5 w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm outline-none transition-shadow placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
            />
            <label htmlFor="contact-message" className="mt-4 block text-sm font-bold">Message</label>
            <textarea
              id="contact-message"
              rows={6}
              maxLength={4000}
              value={contactMessage}
              onChange={(e) => setContactMessage(e.target.value)}
              placeholder="What happened, or what would you like to see?"
              className="mt-1.5 w-full resize-y rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-3 text-sm leading-relaxed outline-none transition-shadow placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
            />
            {contactError && (
              <p className="mt-2 flex items-center gap-1.5 text-[13px]" style={{ color: "var(--fail)" }}>
                <AlertTriangle size={14} /> {contactError}
              </p>
            )}
            {/* A real mailto anchor with target="_blank": the shell hands
                the link to the device's mail app. (Setting
                window.location.href to a mailto: URL instead makes this
                sandboxed frame try to load it as a page, which fails with
                a "couldn't load" error.) */}
            <a
              href={`mailto:?subject=${encodeURIComponent(
                `Multi-Agent Orchestra — message from ${contactName.trim() || "a visitor"}`,
              )}&body=${encodeURIComponent(
                `${contactMessage.trim()}\n\n— ${contactName.trim()}${contactEmail.trim() ? ` (${contactEmail.trim()})` : ""}`,
              )}`}
              target="_blank"
              rel="noreferrer"
              className="btn-3d mt-4 inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-bold"
              style={{ background: "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))", color: "var(--accent-ink)" }}
              onClick={(e) => {
                if (!contactMessage.trim()) {
                  e.preventDefault();
                  setContactError("Write your message first.");
                  return;
                }
                setContactError(null);
              }}
            >
              <AbstractMark kind="mail" size={15} color="var(--accent-ink)" /> Open in email app
            </a>
          </div>
          <p className="mt-4 text-sm text-[var(--dim)]">
            You can also just ask in your Muse chat — the same assistant that runs this
            page can read your message there directly.
          </p>
        </section>
        )}

        {/* ------------------------------ Security ------------------------------ */}
        {view === "security" && (
        <section className="max-w-3xl">
          <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
            SUPPORT › SECURITY
          </p>
          <h2 className="text-depth mt-1.5 flex items-center gap-3 text-3xl font-extrabold tracking-tight">
            <AbstractMark kind="shield" size={28} color="var(--accent-2)" /> Security & encryption
          </h2>
          <div className="mt-5 space-y-3">
            {[
              {
                t: "Encrypted in transit",
                b: "Everything between your device and Muse travels over encrypted HTTPS/TLS connections, so tasks, files and reports are protected while they move.",
              },
              {
                t: "Password-free sign-in, saved for next time",
                b: "You sign in with your name and email address and a 6-digit verification code — there is no password to store or leak, and no phone number is asked for. The code is delivered privately to your own email inbox and is never shown on the sign-in screen: when the server has an email provider configured (keys read from server environment variables, never hard-coded) the provider sends it, and otherwise no code can be sent at all — set RESEND_API_KEY and OTP_EMAIL_FROM in Render → Environment first. The sign-in box shows whether it truly went through; if the email can't be sent, the box says so instead of pretending. Your account (name plus email address) is saved in the workspace database so the same login works on your next visit; codes and session tokens are kept only as SHA-256 hashes, codes expire in 10 minutes, and signing out ends the session, not your runs.",
              },
              {
                t: "Runs live in your private workspace",
                b: "Tasks, steps, message logs, attachments and reports are stored in this workspace's own database inside your Muse account — they are not published, shared or used to train anything from this page.",
              },
              {
                t: "Attachments are handled in the open",
                b: "Files are read in your browser first; their extracted text (or, for images, the Manager's description) is what the agents work from. You can preview exactly what was extracted before you run.",
              },
              {
                t: "You can erase everything",
                b: "Delete any single run from the Tasks page, or wipe all runs at once in Settings. Deletion removes the run's steps, messages and stored attachment with it.",
              },
            ].map((s) => (
              <div key={s.t} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 shadow-[var(--shadow-panel)]">
                <p className="flex items-center gap-2 text-sm font-bold">
                  <AbstractMark kind="lock" size={14} color="var(--accent-2)" /> {s.t}
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{s.b}</p>
              </div>
            ))}
          </div>
        </section>
        )}

        {/* ------------------------------ Privacy ------------------------------ */}
        {view === "privacy" && (
        <section className="max-w-3xl">
          <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
            LEGAL › PRIVACY
          </p>
          <h2 className="text-depth mt-1.5 text-3xl font-extrabold tracking-tight">Privacy</h2>
          <div className="mt-4 space-y-4 text-sm leading-relaxed text-[var(--dim)]">
            <p><strong className="text-[var(--text)]">What is stored.</strong> When you run a task, the workspace stores the task text, any context you add, the extracted text of attachments (and the image/PDF file itself, for preview), each agent's steps and outputs, the hand-off message log, and the final report. That is what lets you reopen, resume and download runs later.</p>
            <p><strong className="text-[var(--text)]">Your account.</strong> When you log in, your name and your email address are stored in the workspace database so you can sign in again with an emailed verification code. Verification codes and session tokens are stored only as hashes; codes expire in 10 minutes. This browser keeps your session token and your settings (workspace name, theme, notification and voice preferences, reduce motion) in its local storage. Voice conversations run through your browser's own speech services and the same model the agents use — spoken messages are handled like typed ones.</p>
            <p><strong className="text-[var(--text)]">Web research.</strong> For tasks that need outside facts, the Research agent sends search queries — derived from your task text — to a web search service and cites what it finds. Don't put secrets in a task you ask it to research.</p>
            <p><strong className="text-[var(--text)]">No advertising, no sale of data.</strong> Nothing on this page tracks you for ads or sells information. There are no third-party analytics here.</p>
            <p><strong className="text-[var(--text)]">Your controls.</strong> Delete any run from the Tasks page or all runs from Settings; deletion removes the run's steps, messages and stored attachment. Signing out only ends the session on this device — it does not delete runs.</p>
          </div>
        </section>
        )}

        {/* ------------------------------ Terms ------------------------------ */}
        {view === "terms" && (
        <section className="max-w-3xl">
          <p className="font-telemetry text-[11px] font-semibold tracking-[0.22em]" style={{ color: "var(--accent-2)" }}>
            LEGAL › TERMS
          </p>
          <h2 className="text-depth mt-1.5 text-3xl font-extrabold tracking-tight">Terms of use</h2>
          <div className="mt-4 space-y-4 text-sm leading-relaxed text-[var(--dim)]">
            <p><strong className="text-[var(--text)]">The service.</strong> The Multi-Agent Orchestra runs a team of AI agents on tasks you submit and returns a combined report. It is provided inside Muse, as-is, for your own work and study.</p>
            <p><strong className="text-[var(--text)]">Check the output.</strong> Agents can be wrong. Dataset statistics are computed from your files in code, and research findings cite their sources, but you are responsible for verifying anything important — prices, dates, figures, advice — before acting on it.</p>
            <p><strong className="text-[var(--text)]">Your content.</strong> Tasks, context and files you submit remain yours. Only submit material you have the right to use, and don't submit other people's private information.</p>
            <p><strong className="text-[var(--text)]">Acceptable use.</strong> Don't use the orchestra to create deceptive, harmful or unlawful content, or to automate spam or impersonation. Runs that break these terms may fail validation and stop.</p>
            <p><strong className="text-[var(--text)]">Availability.</strong> Agent steps run on Muse's infrastructure and can occasionally be interrupted; unfinished runs can be resumed from the last completed step, and no charge is made by this page for any run.</p>
          </div>
        </section>
        )}
      </main>

      {/* ================= Footer ================= */}
      <footer className="border-t border-[var(--border)]">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-7 sm:px-6 min-[2000px]:max-w-[1500px] min-[3000px]:max-w-[1900px]">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="flex items-center gap-2 text-[13px] font-extrabold tracking-[0.14em]">
              <AbstractMark kind="orbit" size={15} color="var(--accent-2)" /> MULTI-AGENT OS
            </span>
            {(
              [
                { key: "about", label: "About" },
                { key: "help", label: "Help & FAQ" },
                { key: "contact", label: "Contact" },
                { key: "security", label: "Security" },
                { key: "privacy", label: "Privacy" },
                { key: "terms", label: "Terms" },
              ] as { key: View; label: string }[]
            ).map((l) => (
              <button
                key={l.key}
                type="button"
                onClick={() => goTo(l.key)}
                className="py-1 text-[13px] font-semibold text-[var(--dim)] transition-colors hover:text-[var(--text)]"
              >
                {l.label}
              </button>
            ))}
            <span className="font-telemetry ml-auto text-[11px] text-[var(--dim)]">
              {runsList.length} runs · {runsList.filter((r) => r.status === "completed").length} reports delivered
            </span>
          </div>
          <p className="text-[12px] leading-relaxed text-[var(--dim)]">
            One task in, a finished report out. Runs, files and reports stay in your Muse
            workspace; your account is saved there too, so your login works on any visit.
          </p>
        </div>
      </footer>
      </div>

      {/* ================= Floating voice controls + panel ================= */}
      <div className="fixed bottom-safe-offset-5 right-4 z-40 flex flex-col items-end gap-2">
        {voicePanelOpen && (
          <div
            className="w-[86vw] max-w-sm rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-pop)]"
            role="dialog"
            aria-label="Voice conversation with Spark"
          >
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${listening ? "node-running" : ""}`}
                style={{ background: listening ? "var(--fail)" : "var(--accent-2)" }}
                aria-hidden="true"
              />
              <p className="min-w-0 flex-1 text-[13px] font-bold" aria-live="polite">
                {listening
                  ? voiceHeard
                    ? `Hearing: “${voiceHeard}”`
                    : "Listening — speak now…"
                  : voiceThinking
                    ? "Spark is thinking…"
                    : speaking
                      ? "Spark is speaking…"
                      : voiceMicBlocked
                        ? "Microphone unavailable"
                        : "Voice on"}
              </p>
              <button
                type="button"
                onClick={() => {
                  endVoiceSession();
                  stopSpeaking();
                  setVoiceNote("Voice assistant off.");
                }}
                aria-label="End voice conversation"
                className="shrink-0 rounded-full border border-[var(--border)] px-3 py-1.5 text-[12px] font-bold transition-colors hover:bg-[var(--surface-3)]"
              >
                End
              </button>
            </div>
            {voiceNote && (
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--text)]">{voiceNote}</p>
            )}
            {voiceTurns.length > 0 && (
              <div className="mt-2.5 space-y-1.5 border-t border-[var(--border)] pt-2.5" aria-label="Voice conversation so far">
                {voiceTurns.slice(-3).map((t, i) => (
                  <p key={i} className="text-[13px] leading-relaxed">
                    <span className="font-telemetry mr-1.5 text-[10px] font-semibold tracking-widest" style={{ color: t.role === "user" ? "var(--dim)" : "var(--accent-2)" }}>
                      {t.role === "user" ? "YOU" : "SPARK"}
                    </span>
                    <span className={t.role === "user" ? "text-[var(--dim)]" : ""}>{t.text}</span>
                  </p>
                ))}
              </div>
            )}
            {voiceMicBlocked && (
              <button
                type="button"
                onClick={() => void toggleVoiceSession()}
                className="mt-3 flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-bold transition-opacity hover:opacity-90"
                style={{ background: "var(--accent)", color: "var(--on-accent)" }}
              >
                <Mic size={14} /> Try the microphone again
              </button>
            )}
            {speaking && (
              <button
                type="button"
                onClick={stopSpeaking}
                className="mt-2.5 flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1.5 text-[12px] font-semibold transition-colors hover:bg-[var(--surface-3)]"
              >
                <Square size={12} /> Stop speaking
              </button>
            )}
          </div>
        )}
        {speaking && (
          <button
            type="button"
            onClick={stopSpeaking}
            aria-label="Stop speaking"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-panel)] transition-colors hover:bg-[var(--surface-2)]"
          >
            <Square size={15} />
          </button>
        )}
        {recognitionSupported ? (
          <button
            type="button"
            onClick={() => void toggleVoiceSession()}
            aria-pressed={voiceSession}
            aria-label={
              voiceSession
                ? listening || voiceThinking || speaking
                  ? "End voice conversation with Spark"
                  : "Listen again — voice conversation with Spark is on"
                : "Talk to Spark — voice assistant"
            }
            className={`flex h-14 w-14 items-center justify-center rounded-full ${listening ? "node-live" : ""}`}
            style={{
              background:
                "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
              color: "var(--on-accent)",
              boxShadow: "var(--shadow-btn)",
              border: voiceSession ? "2px solid var(--accent-2)" : "2px solid transparent",
            }}
          >
            {listening ? <Square size={19} /> : <Mic size={22} />}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void toggleVoiceSession()}
            aria-label="Talk to Spark — voice assistant (voice isn't supported in this browser)"
            className="flex h-14 w-14 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-panel)] transition-colors hover:bg-[var(--surface-2)]"
            style={{ color: "var(--dim)" }}
          >
            <MicOff size={21} />
          </button>
        )}
      </div>

      {/* ================= ⌘K command palette ================= */}
      {paletteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[10vh]"
          role="dialog"
          aria-modal="true"
          aria-label="Search and commands"
        >
          <button
            type="button"
            aria-label="Close search"
            className="absolute inset-0 bg-black/65"
            onClick={() => setPaletteOpen(false)}
          />
          <div className="hud-frame relative flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-[18px] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-pop)]">
            <div className="flex items-center gap-2.5 border-b border-[var(--border)] px-4 py-3">
              <Search size={16} className="shrink-0 text-[var(--dim)]" aria-hidden="true" />
              <input
                autoFocus
                type="text"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && paletteItems[0]) paletteItems[0].act();
                }}
                placeholder="Search runs, pages, use cases…"
                aria-label="Search runs, pages and use cases"
                className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--dim)]"
                style={{ boxShadow: "none" }}
              />
              <kbd className="font-telemetry shrink-0 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--dim)]">
                ESC
              </kbd>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto py-2">
              {paletteItems.length === 0 && (
                <p className="px-4 py-3 text-sm text-[var(--dim)]">No matches for “{paletteQuery}”.</p>
              )}
              {paletteItems.slice(0, 14).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.act}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[var(--surface-2)]"
                >
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">{item.label}</span>
                  <span className="font-telemetry shrink-0 text-[10px] tracking-wide text-[var(--dim)]">
                    {item.hint}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================= Log in (name + email, emailed verification code) ================= */}
      {authOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center px-4"
          role="dialog"
          aria-modal="true"
          aria-label="Log in"
        >
          <button
            type="button"
            aria-label="Close log in"
            className="absolute inset-0 bg-black/65"
            onClick={() => setAuthOpen(false)}
          />
          <div className="hud-frame relative max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto overflow-x-clip rounded-[22px] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[var(--shadow-pop)] sm:p-7">
            <span className="glow-blob glow-cyan -right-16 -top-20 h-48 w-48 opacity-50" aria-hidden="true" />
            <span className="glow-blob glow-royal -bottom-24 -left-16 h-52 w-52 opacity-40" aria-hidden="true" />
            <div className="relative flex flex-col items-center text-center">
              <span
                className="flex h-12 w-12 items-center justify-center rounded-2xl border"
                style={{
                  borderColor: "rgb(from var(--accent-2) r g b / 0.5)",
                  background: "linear-gradient(155deg, rgb(from var(--accent-2) r g b / 0.22), rgb(from var(--bg) r g b / 0.5))",
                  boxShadow: "var(--shadow-node)",
                }}
              >
                <AbstractMark kind="orbit" size={22} color="var(--accent-2)" />
              </span>
              <p className="font-telemetry mt-3.5 flex items-center gap-2 text-[10px] font-semibold tracking-[0.22em] text-[var(--dim)]">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: "var(--pass)" }} aria-hidden="true" />
                MULTI-AGENT ORCHESTRA
              </p>
              <h2 className="mt-2 text-2xl font-extrabold tracking-tight">
                {authStep === "code" ? "Check your email" : "Log in"}
              </h2>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {authStep === "code"
                  ? `Enter the 6-digit verification code we sent to ${authIdentifier.trim()}.`
                  : "Enter your name and email address — we send a verification code to that email. Enter the code from your mail and you're in; your login is saved for next time."}
              </p>
            </div>

            {authStep === "details" && (
              <>
                <form
                  className="relative mt-5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendCode();
                  }}
                >
                  <div>
                    <label htmlFor="auth-name" className="block text-sm font-bold">Your name</label>
                    <input
                      id="auth-name"
                      type="text"
                      {...FIELDS.verifyOtp.name}
                      autoComplete="name"
                      value={authName}
                      onChange={(e) => setAuthName(e.target.value)}
                      placeholder="Enter your name"
                      className="mt-1.5 w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm outline-none transition-shadow placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
                    />
                  </div>
                  <div className="mt-4">
                    <label htmlFor="auth-identifier" className="block text-sm font-bold">
                      Email address
                    </label>
                    <input
                      id="auth-identifier"
                      {...FIELDS.requestOtp.identifier}
                      type="email"
                      autoComplete="email"
                      value={authIdentifier}
                      onChange={(e) => setAuthIdentifier(e.target.value)}
                      placeholder="Enter your email address"
                      className="mt-1.5 w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-sm outline-none transition-shadow placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
                    />
                  </div>
                  {authError && (
                    <p className="mt-2.5 flex items-center gap-1.5 text-[13px]" style={{ color: "var(--fail)" }}>
                      <AlertTriangle size={14} /> {authError}
                    </p>
                  )}
                  {authNotice && (
                    <div
                      className="mt-3 rounded-[12px] border px-4 py-3"
                      style={{
                        borderColor: "rgb(from var(--accent-2) r g b / 0.55)",
                        background: "linear-gradient(150deg, rgb(from var(--accent-2) r g b / 0.14), rgb(from var(--accent) r g b / 0.08))",
                      }}
                    >
                      <p className="text-[13px] leading-relaxed">{authNotice}</p>
                      <button
                        type="button"
                        onClick={() => setAuthOpen(false)}
                        className="btn-3d mt-3 w-full rounded-full px-5 py-2.5 text-[13px] font-extrabold"
                        style={{
                          background: "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
                          color: "var(--accent-ink)",
                        }}
                      >
                        Continue without signing in →
                      </button>
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={requestOtpMut.isPending}
                    className="btn-3d mt-5 w-full rounded-full px-6 py-3 text-[15px] font-extrabold disabled:opacity-60"
                    style={{
                      background: "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
                      color: "var(--accent-ink)",
                    }}
                  >
                    {requestOtpMut.isPending ? "Sending…" : "Send verification code →"}
                  </button>
                  <p className="mt-3.5 flex items-start justify-center gap-1.5 text-center text-[12px] leading-relaxed text-[var(--dim)]">
                    <AbstractMark kind="lock" size={12} color="var(--dim)" />
                    <span>
                      Your verification code is sent privately to the email address you
                      enter above — it is never shown on this screen. No phone number,
                      no password. Codes expire in 10 minutes and are stored only as
                      hashes.
                    </span>
                  </p>
                </form>
              </>
            )}

            {authStep === "code" && (
              <form
                className="relative mt-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!/^\d{6}$/.test(authCode.trim())) {
                    setAuthError("Enter the 6-digit code.");
                    return;
                  }
                  setAuthError(null);
                  setAuthNotice(null);
                  verifyOtpMut.mutate();
                }}
              >
                {otpNotice && (
                  <div
                    className="rounded-[12px] border px-4 py-3 text-center"
                    style={{
                      borderColor: "rgb(from var(--accent-2) r g b / 0.55)",
                      background: "linear-gradient(150deg, rgb(from var(--accent-2) r g b / 0.16), rgb(from var(--accent) r g b / 0.1))",
                    }}
                  >
                    <p className="flex items-center justify-center gap-1.5 text-[13px] font-semibold text-[var(--text)]">
                      <AbstractMark kind="mail" size={14} color="var(--accent-2)" />
                      {otpNotice}
                    </p>
                    <p className="mt-1 text-[12px] text-[var(--dim)]">
                      The code was sent only to your own email address — it is never shown on this screen.
                    </p>
                  </div>
                )}
                {otpDelivery && (
                  <div
                    className="mt-3 rounded-[12px] border px-4 py-3"
                    style={{
                      borderColor:
                        otpDelivery.status === "failed"
                          ? "rgb(from var(--fail) r g b / 0.6)"
                          : "var(--border)",
                      background: "var(--surface-2)",
                    }}
                    role="status"
                  >
                    {otpDelivery.status === "sending" && (
                      <div>
                        <p className="flex items-center gap-2 text-[13px] font-semibold">
                          <span className="node-running h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--accent-2)" }} aria-hidden="true" />
                          Sending your code now — it can take a minute to arrive. This line updates when it's sent.
                        </p>
                        <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--dim)]">
                          The code goes to {authIdentifier.trim()} — the email address you entered — so check that inbox (and spam). It is sent by the server's email provider (Resend). If delivery can't be confirmed, this line will say why instead of leaving you waiting.
                        </p>
                      </div>
                    )}
                    {otpDelivery.status === "sent" && (
                      <p className="flex items-center gap-2 text-[13px] font-semibold">
                        <AbstractMark kind="seal" size={14} color="var(--pass)" />
                        Code delivered{otpDelivery.channel ? ` via ${otpDelivery.channel}` : ""} to {authIdentifier.trim()} — check your inbox and enter it below.
                      </p>
                    )}
                    {otpDelivery.status === "failed" && (
                      <div>
                        <p className="flex items-start gap-2 text-[13px] font-semibold" style={{ color: "var(--fail)" }}>
                          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                          <span>
                            The code couldn't be delivered{otpDelivery.note ? `: ${otpDelivery.note}` : "."}{" "}
                            <span className="font-normal text-[var(--text)]">
                              No code will arrive in this inbox. You are not stuck: resend to try again, or go back and check the email address.
                            </span>
                          </span>
                        </p>
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-4">
                  <label htmlFor="auth-code" className="block text-sm font-bold">6-digit code</label>
                  <input
                    id="auth-code"
                    {...FIELDS.verifyOtp.code}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={authCode}
                    onChange={(e) => setAuthCode(e.target.value.replace(/[^\d]/g, ""))}
                    placeholder="••••••"
                    className="font-telemetry mt-1.5 w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-3 text-center text-xl tracking-[0.4em] outline-none transition-shadow placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
                  />
                </div>
                {authError && (
                  <p className="mt-2.5 flex items-center gap-1.5 text-[13px]" style={{ color: "var(--fail)" }}>
                    <AlertTriangle size={14} /> {authError}
                  </p>
                )}
                {authNotice && (
                  <div
                    className="mt-3 rounded-[12px] border px-4 py-3"
                    style={{
                      borderColor: "rgb(from var(--accent-2) r g b / 0.55)",
                      background: "linear-gradient(150deg, rgb(from var(--accent-2) r g b / 0.14), rgb(from var(--accent) r g b / 0.08))",
                    }}
                  >
                    <p className="text-[13px] leading-relaxed">{authNotice}</p>
                    <button
                      type="button"
                      onClick={() => setAuthOpen(false)}
                      className="btn-3d mt-3 w-full rounded-full px-5 py-2.5 text-[13px] font-extrabold"
                      style={{
                        background: "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
                        color: "var(--accent-ink)",
                      }}
                    >
                      Continue without signing in →
                    </button>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={verifyOtpMut.isPending}
                  className="btn-3d mt-5 w-full rounded-full px-6 py-3 text-[15px] font-extrabold disabled:opacity-60"
                  style={{
                    background: "linear-gradient(160deg, color-mix(in srgb, var(--accent-2) 65%, #ffffff), var(--accent) 55%, color-mix(in srgb, var(--accent) 72%, #000000))",
                    color: "var(--accent-ink)",
                  }}
                >
                  {verifyOtpMut.isPending ? "Checking code…" : "Verify & log in →"}
                </button>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={requestOtpMut.isPending || resendLeft > 0}
                    onClick={() => requestOtpMut.mutate()}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 text-[13px] font-extrabold transition-colors disabled:opacity-60"
                    style={{ color: "var(--accent-2)" }}
                  >
                    {requestOtpMut.isPending
                      ? "Sending…"
                      : resendLeft > 0
                        ? `Resend code in ${resendLeft}s`
                        : "Resend code"}
                  </button>
                  <button
                    type="button"
                    onClick={backToDetails}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 text-[13px] font-extrabold text-[var(--text)] transition-colors"
                  >
                    ← Go back
                  </button>
                </div>
                <p className="mt-3 text-center text-[13px] font-semibold text-[var(--dim)]">
                  Code not arriving? Check your spam folder — or go back and make
                  sure the email address is right, then resend.
                </p>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
