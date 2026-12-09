// Standalone REST client for the deployable build.
// Same method names / response shapes as the Muse v20 actions
// (planRun / executeStep / finalizeRun / listRuns / getRun / deleteRun /
//  requestOtp / verifyOtp / getSession / signOutAccount / updateAccountName /
//  createConversation / listConversations / deleteConversation /
//  voiceReply / wipeWorkspace) so App.tsx works unchanged.
// No SDK, plain fetch to /api/*. No API keys anywhere in this file.

export type StepView = {
  id: number;
  seq: number;
  agent: string;
  objective: string;
  status: string;
  output: Record<string, unknown> | null;
  error: string | null;
  attempts: number;
  durationMs: number | null;
};

export type MessageView = {
  id: number;
  sender: string;
  receiver: string;
  kind: string;
  body: string;
  createdAt: string;
};

export type AttachmentView = {
  name: string;
  kind: string;
  mimeType: string | null;
  textPreview: string | null;
  imageUrl: string | null;
  pdfUrl: string | null;
};

export type RunView = {
  id: number;
  conversationId: number | null;
  taskText: string;
  exampleKey: string | null;
  hasDataset: boolean;
  contextText: string | null;
  attachment: AttachmentView | null;
  status: string;
  plan: Record<string, unknown> | null;
  final: Record<string, unknown> | null;
  error: string | null;
  retryCount: number;
  durationMs: number | null;
  createdAt: string;
  steps: StepView[];
  messages: MessageView[];
};

export type RunSummary = {
  id: number;
  conversationId: number | null;
  taskText: string;
  exampleKey: string | null;
  status: string;
  title: string | null;
  createdAt: string;
  durationMs: number | null;
  retryCount: number;
};

export type AccountView = {
  name: string | null;
  identifier: string;
  kind: "email";
};

export type ConversationView = {
  id: number;
  title: string;
  createdAt: string;
  runCount: number;
};

export type VoiceReply = {
  reply: string;
  action: "none" | "fill_task" | "start_task" | "navigate" | "read_report";
  taskText: string | null;
  view: string | null;
  followUp: boolean;
};

async function call<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      /* keep default */
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export type AttachmentInput = {
  name: string;
  kind: "csv" | "text" | "pdf" | "doc" | "image";
  mimeType: string;
  textContent: string | null;
  image: { dataBase64: string; mimeType: string } | null;
  // Scanned / image-only PDF: its pages rendered to JPEGs so the Manager
  // can read the document with vision (v22/v30).
  pageImages: { dataBase64: string; mimeType: string }[] | null;
  pdfBase64: string | null;
};

export const api = {
  planRun: (args: {
    taskText: string;
    conversationId?: number | null;
    exampleKey?: string | null;
    datasetCsv?: string | null;
    contextText?: string | null;
    attachment?: AttachmentInput | null;
  }) => call<{ run: RunView }>("/api/planRun", args),
  executeStep: (args: { runId: number; stepId: number }) =>
    call<{ run: RunView }>("/api/executeStep", args),
  finalizeRun: (args: { runId: number }) =>
    call<{ run: RunView }>("/api/finalizeRun", args),
  listRuns: (args: { limit?: number }) =>
    call<{ runs: RunSummary[] }>("/api/listRuns", args),
  getRun: (args: { runId: number }) => call<{ run: RunView }>("/api/getRun", args),
  deleteRun: (args: { runId: number }) => call<{ ok: true }>("/api/deleteRun", args),
  // v30 login: name + email only. The 6-digit code is emailed privately
  // to the address entered and is NEVER returned to the client.
  // delivery: "sent" (Resend delivered it) or "not_configured" (no
  // Resend key on the server, so no code was sent).
  requestOtp: (args: { identifier: string; kind: "email" }) =>
    call<{ ok: true; delivery: "sent" | "agent" | "not_configured"; expiresInMinutes: number }>("/api/requestOtp", args),
  getOtpDelivery: (args: { identifier: string; kind: "email" }) =>
    call<{ status: "none" | "sending" | "sent" | "failed"; channel: string | null; note: string | null }>("/api/getOtpDelivery", args),
  verifyOtp: (args: { identifier: string; kind: "email"; code: string; name?: string | null }) =>
    call<{ ok: true; token: string; isNewAccount: boolean; account: AccountView }>("/api/verifyOtp", args),
  getSession: (args: { token: string }) =>
    call<{ account: AccountView | null }>("/api/getSession", args),
  signOutAccount: (args: { token: string }) =>
    call<{ ok: true }>("/api/signOutAccount", args),
  updateAccountName: (args: { token: string; name: string }) =>
    call<{ account: AccountView | null }>("/api/updateAccountName", args),
  createConversation: (args: { title?: string | null }) =>
    call<{ conversation: { id: number; title: string; createdAt: string } }>("/api/createConversation", args),
  listConversations: (args: Record<string, never>) =>
    call<{ conversations: ConversationView[] }>("/api/listConversations", args),
  deleteConversation: (args: { conversationId: number }) =>
    call<{ ok: true }>("/api/deleteConversation", args),
  voiceReply: (args: {
    message: string;
    view: string;
    composerText: string;
    activeRunStatus: string | null;
    turns: { role: "user" | "assistant"; text: string }[];
  }) => call<VoiceReply>("/api/voiceReply", args),
  wipeWorkspace: (args: Record<string, never>) =>
    call<{ ok: true }>("/api/wipeWorkspace", args),
  health: () => call<{ ok: boolean; gemini: boolean; model: string }>("/api/health", {}),
};
