// Accounts, OTP sign-in, conversations and the voice assistant —
// standalone equivalents of the Muse v30 actions.
// v30 login: name + email address only — no phone number, no password.
// The 6-digit code is sent privately to the email address entered via
// Resend (RESEND_API_KEY + OTP_EMAIL_FROM, read from environment
// variables only, never hard-coded). The code is NEVER returned to the
// client and never shown on screen. If no Resend key is configured,
// requestOtp reports delivery "not_configured" and no usable code is
// created — the sign-in box says so instead of pretending a code went
// out. There is no Muse-assistant delivery route on a standalone server.
// Codes and session tokens are stored only as SHA-256 hashes; codes
// expire in 10 minutes, sessions in 30 days.

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "./db";
import { completeJson } from "./gemini";

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
function randomHex(bytes: number): string {
  return randomBytes(bytes).toString("hex");
}
function normalizeIdentifier(raw: string, kind: "email"): string {
  return raw.trim().toLowerCase();
}
function identifierValid(identifier: string, kind: "email"): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
}

function resendConfig(): { apiKey: string; from: string } | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.OTP_EMAIL_FROM?.trim();
  return apiKey && from ? { apiKey, from } : null;
}

async function sendCodeByEmail(identifier: string, code: string): Promise<{ status: "sent" | "failed"; reason: string | null }> {
  const cfg = resendConfig();
  if (!cfg) return { status: "failed", reason: null };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: cfg.from,
        to: [identifier],
        subject: "Your Multi-Agent Orchestra sign-in code",
        text: `Your one-time sign-in code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
      }),
    });
    if (!res.ok) return { status: "failed", reason: `The email provider rejected the send (HTTP ${res.status}).` };
    return { status: "sent", reason: null };
  } catch {
    return { status: "failed", reason: "The email provider could not be reached." };
  }
}
type AccountRow = { id: number; identifier: string; kind: string; name: string | null };
function accountView(a: AccountRow) {
  return { name: a.name, identifier: a.identifier, kind: "email" as const };
}
function accountByToken(token: string): AccountRow | null {
  const tokenHash = sha256(token);
  const sess = db
    .query("SELECT * FROM auth_sessions WHERE token_hash = ?")
    .get(tokenHash) as { account_id: number; expires_at: number } | undefined;
  if (!sess || sess.expires_at < Date.now()) return null;
  const acc = db.query("SELECT * FROM accounts WHERE id = ?").get(sess.account_id) as AccountRow | undefined;
  return acc ?? null;
}

export async function requestOtp(args: { identifier: string; kind: "email" }) {
  const identifier = normalizeIdentifier(args.identifier, args.kind);
  if (!identifierValid(identifier, args.kind)) {
    throw new Error("Enter a valid email address.");
  }
  // No email provider configured: no code is created or sent. The client
  // shows this as a calm notice with "Continue without signing in".
  if (!resendConfig()) {
    return { ok: true as const, delivery: "not_configured" as const, expiresInMinutes: OTP_TTL_MS / 60000 };
  }
  const rand = Math.floor(100000 + Math.random() * 900000);
  const code = String(rand);
  const codeHash = sha256(`${identifier}:${code}`);
  const sent = await sendCodeByEmail(identifier, code);
  if (sent.status === "failed") {
    throw new Error(
      `The verification code could not be sent. ${sent.reason ?? ""} Check the email address and try again.`,
    );
  }
  db.query("UPDATE otp_codes SET consumed = 1 WHERE identifier = ?").run(identifier);
  const ins = db
    .query(
      "INSERT INTO otp_codes (identifier, code_hash, expires_at, created_at, delivery_status, delivery_channel) VALUES (?, ?, ?, ?, 'sent', 'Email (Resend)')",
    )
    .run(identifier, codeHash, Date.now() + OTP_TTL_MS, Date.now());
  void ins;
  return { ok: true as const, delivery: "sent" as const, expiresInMinutes: OTP_TTL_MS / 60000 };
}

export function getOtpDelivery(args: { identifier: string; kind: "email" }) {
  const identifier = normalizeIdentifier(args.identifier, args.kind);
  const row = db
    .query("SELECT * FROM otp_codes WHERE identifier = ? ORDER BY id DESC LIMIT 1")
    .get(identifier) as
    | { delivery_status: string | null; delivery_channel: string | null; delivery_note: string | null; consumed: number; expires_at: number }
    | undefined;
  if (!row || row.consumed === 1 || !row.delivery_status) {
    return { status: "none" as const, channel: null as string | null, note: null as string | null };
  }
  if (row.delivery_status === "sending" && row.expires_at < Date.now()) {
    return {
      status: "failed" as const,
      channel: row.delivery_channel,
      note: "The code expired before its delivery was confirmed, so it can no longer be used. Resend to get a fresh code.",
    };
  }
  return {
    status: row.delivery_status as "sending" | "sent" | "failed",
    channel: row.delivery_channel,
    note: row.delivery_note,
  };
}

export function verifyOtp(args: {
  identifier: string;
  kind: "email";
  code: string;
  name?: string | null;
}) {
  const identifier = normalizeIdentifier(args.identifier, args.kind);
  const now = Date.now();
  const otp = db
    .query("SELECT * FROM otp_codes WHERE identifier = ? ORDER BY id DESC LIMIT 1")
    .get(identifier) as { id: number; code_hash: string; expires_at: number; attempts: number; consumed: number } | undefined;
  if (!otp || otp.consumed === 1) throw new Error("No live code for that login — request a new code.");
  if (otp.expires_at < now) throw new Error("That code has expired — request a new one.");
  if (otp.attempts >= OTP_MAX_ATTEMPTS) throw new Error("Too many wrong tries for that code — request a new one.");
  if (sha256(`${identifier}:${args.code}`) !== otp.code_hash) {
    db.query("UPDATE otp_codes SET attempts = ? WHERE id = ?").run(otp.attempts + 1, otp.id);
    throw new Error("That code doesn't match — check it and try again.");
  }
  db.query("UPDATE otp_codes SET consumed = 1 WHERE id = ?").run(otp.id);

  let account = db.query("SELECT * FROM accounts WHERE identifier = ?").get(identifier) as AccountRow | undefined;
  const isNewAccount = !account;
  if (!account) {
    const ins = db
      .query("INSERT INTO accounts (identifier, kind, name, created_at, last_login_at) VALUES (?, ?, ?, ?, ?)")
      .run(identifier, args.kind, args.name ?? null, now, now);
    account = db.query("SELECT * FROM accounts WHERE id = ?").get(Number(ins.lastInsertRowid)) as AccountRow;
  } else {
    db.query("UPDATE accounts SET last_login_at = ? WHERE id = ?").run(now, account.id);
    if (args.name && !account.name) {
      db.query("UPDATE accounts SET name = ? WHERE id = ?").run(args.name, account.id);
      account = { ...account, name: args.name };
    }
  }
  if (!account) throw new Error("The account could not be saved.");
  const token = randomHex(32);
  db.query("INSERT INTO auth_sessions (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(
    sha256(token),
    account.id,
    now + SESSION_TTL_MS,
    now,
  );
  return { ok: true as const, token, isNewAccount, account: accountView(account) };
}

export function getSession(args: { token: string }) {
  const account = args.token ? accountByToken(args.token) : null;
  return { account: account ? accountView(account) : null };
}

export function signOutAccount(args: { token: string }) {
  db.query("DELETE FROM auth_sessions WHERE token_hash = ?").run(sha256(args.token));
  return { ok: true as const };
}

export function updateAccountName(args: { token: string; name: string }) {
  const account = accountByToken(args.token);
  if (!account) throw new Error("Your session has expired — sign in again to save your name.");
  db.query("UPDATE accounts SET name = ? WHERE id = ?").run(args.name, account.id);
  const updated = db.query("SELECT * FROM accounts WHERE id = ?").get(account.id) as AccountRow;
  return { account: updated ? accountView(updated) : null };
}

export function createConversation(args: { title?: string | null }) {
  const count = (db.query("SELECT COUNT(*) AS n FROM conversations").get() as { n: number }).n;
  const title = args.title ?? `New chat ${count + 1}`;
  const ins = db
    .query("INSERT INTO conversations (title, created_at) VALUES (?, ?)")
    .run(title, Date.now());
  const row = db.query("SELECT * FROM conversations WHERE id = ?").get(Number(ins.lastInsertRowid)) as {
    id: number;
    title: string;
    created_at: number;
  };
  return { conversation: { id: row.id, title: row.title, createdAt: new Date(row.created_at).toISOString() } };
}

export function listConversations() {
  const rows = db.query("SELECT * FROM conversations ORDER BY id DESC").all() as {
    id: number;
    title: string;
    created_at: number;
  }[];
  const runRows = db.query("SELECT conversation_id FROM runs").all() as { conversation_id: number | null }[];
  const counts = new Map<number, number>();
  for (const r of runRows) {
    if (r.conversation_id != null) counts.set(r.conversation_id, (counts.get(r.conversation_id) ?? 0) + 1);
  }
  return {
    conversations: rows.map((c) => ({
      id: c.id,
      title: c.title,
      createdAt: new Date(c.created_at).toISOString(),
      runCount: counts.get(c.id) ?? 0,
    })),
  };
}

export function deleteConversation(args: { conversationId: number }) {
  db.query("UPDATE runs SET conversation_id = NULL WHERE conversation_id = ?").run(args.conversationId);
  db.query("DELETE FROM conversations WHERE id = ?").run(args.conversationId);
  return { ok: true as const };
}

export function wipeWorkspace() {
  db.query("DELETE FROM run_messages").run();
  db.query("DELETE FROM run_steps").run();
  db.query("DELETE FROM runs").run();
  db.query("DELETE FROM conversations").run();
  // Accounts and sign-in sessions are kept (same as v20).
  return { ok: true as const };
}

const voiceReplySchema = z.object({
  reply: z.string(),
  action: z.enum(["none", "fill_task", "start_task", "navigate", "read_report"]),
  taskText: z.string().nullable(),
  view: z.string().nullable(),
  followUp: z.boolean(),
});

export async function voiceReply(args: {
  message: string;
  view: string;
  composerText: string;
  activeRunStatus: string | null;
  turns: { role: "user" | "assistant"; text: string }[];
}) {
  const history = args.turns.map((t) => `${t.role === "user" ? "User" : "Spark"}: ${t.text}`).join("\n");
  const prompt = [
    `You are Spark, the friendly voice assistant inside the Multi-Agent Orchestra app, talking out loud with the user. Be conversational, smart and helpful — like a good assistant in a chat, not a command parser.`,
    `THE APP: The user gives one task; a Manager agent splits it for Research, Data, Coding and Analysis agents; Validation checks every hand-off; the user gets one combined report with charts, tables and code. Pages: Orchestra (the task composer), Overview, Workspace (one run's pipeline and report), Tasks (run history), Conversations (agent hand-off logs and chats), Settings, Help & FAQ, About, Contact, Security, Privacy, Terms. A run takes about 2-3 minutes. Users can attach CSV, Excel, PDF, Word, text files or images to a task. There are ready-made examples (student performance, online store sales, household expenses, fitness log, shopping list, trip plan, budget, study plan).`,
    `CONTEXT: The user is on the "${args.view}" page. Task box right now: ${args.composerText ? `"${args.composerText}"` : "(empty)"}. ${args.activeRunStatus ? `A run is open with status "${args.activeRunStatus}".` : "No run is open."}`,
    history ? `RECENT VOICE CONVERSATION:\n${history}` : "",
    `USER JUST SAID: "${args.message}"`,
    `Decide the reply and ONE action:
- If they state a clear task for the orchestra (research, analysis, a plan, a report…): action "fill_task" with taskText cleaned up as a task instruction, reply confirming what you put in the box and suggesting they say "start task" — unless they also said to start/run it, then action "start_task" with the same taskText.
- If they ask to start/run the task that is already in the box: action "start_task", taskText null.
- If they ask to open/go to a page: action "navigate", view = the page key (orchestra, overview, workspace, tasks, conversations, settings, help, about, contact, security, privacy, terms).
- If they ask to hear the report: action "read_report".
- If what they want is unclear, too vague to act on, or missing one key detail: action "none", ask ONE short follow-up question, followUp true.
- Otherwise (questions about the app, small talk, opinions): answer in plain words, action "none"; set followUp true when you end by asking them something or offering a next step.
Rules for the reply text: it will be SPOKEN aloud — plain words only, no markdown, no lists, no emoji. Keep it short: one to three sentences. Sound like Spark: warm, direct, a little playful when it fits, never robotic. When you act, briefly say what you are doing. Suggest the single best next step when there is an obvious one.`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return completeJson("voice", prompt, voiceReplySchema);
}
