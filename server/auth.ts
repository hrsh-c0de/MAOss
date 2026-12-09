// Conversations and the voice assistant — standalone equivalents of the
// Muse actions.
// v36: OTP login is REMOVED entirely. There is no 6-digit code, no phone,
// no password, no Log in/Register, no Resend/email code flow anywhere in
// this build — the client saves name + email locally only (see
// client/src/App.tsx). This module now holds only conversations,
// wipeWorkspace and voiceReply.

import { z } from "zod";
import { db } from "./db";
import { completeJson } from "./gemini";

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
