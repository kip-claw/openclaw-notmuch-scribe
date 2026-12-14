#!/usr/bin/env node
// Turn a notmuch `show --format=json` thread dump into a normalized record:
// plain-text message bodies with quoted replies stripped, a deterministic
// prefilter verdict (automated sender / mailing list / keep), and, for
// anything not filtered out, a small triage-request payload an agent can
// use to decide whether the thread is worth remembering. Modeled on
// OpenClaw's own gmail-normalize.mjs (part of knowledge-source-ingest).
//
// Usage:
//   notmuch-read.mjs thread --id <id> | notmuch-normalize.mjs [--self you@example.com]
//
// Output: one JSON object on stdout. See docs/plan.md for the overall design.

import { notmuchRawHeaders } from "./notmuch-remote.mjs";

const MAX_EXCERPT_CHARS = 300;
const MAX_MESSAGES_EXCERPTED = 3;

// Addresses/local-parts that are almost never worth remembering on their own.
// Matched against the From header; cheap, no extra round trip.
const AUTOMATED_SENDER_RE =
  /(^|[._-])(no-?reply|do-?not-?reply|notification|mailer-daemon|bounce|forms?)([._-]|@)/i;

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      const value =
        argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      flags[key] = value;
    }
  }
  return flags;
}

// notmuch show --format=json nests messages as [msg, [replies...]] pairs
// inside per-thread-root arrays. Flatten to a plain list in thread order.
function flattenMessages(threadJson) {
  const out = [];
  function walk(nodeList) {
    for (const [msg, replies] of nodeList) {
      if (msg) out.push(msg);
      if (replies && replies.length) walk(replies);
    }
  }
  for (const root of threadJson) walk(root);
  return out;
}

// Recursively extract the first text/plain (falling back to text/html,
// crudely stripped of tags) part from a notmuch MIME body tree.
function extractText(bodyParts) {
  let plain = null;
  let html = null;
  for (const part of bodyParts || []) {
    const ct = (part["content-type"] || "").toLowerCase();
    if (ct === "text/plain" && typeof part.content === "string") {
      plain = plain ?? part.content;
    } else if (ct === "text/html" && typeof part.content === "string") {
      html = html ?? part.content;
    } else if (Array.isArray(part.content)) {
      const nested = extractText(part.content);
      if (nested.plain) plain = plain ?? nested.plain;
      if (nested.html) html = html ?? nested.html;
    }
  }
  return { plain, html };
}

function stripHtml(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// Strip common quoted-reply boilerplate: lines starting with ">", and
// everything from the first "On ... wrote:" / Outlook "From: ... Sent:"
// quote header onward.
function stripQuoted(text) {
  const quoteHeaderRe =
    /\n[ \t]*On .{0,80} wrote:[\s\S]*$|\n[ \t]*-{2,}\s*Original Message\s*-{2,}[\s\S]*$|\nFrom:.{0,120}\nSent:[\s\S]*$/i;
  let body = text.replace(quoteHeaderRe, "");
  body = body
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join("\n");
  return body.replace(/\n{3,}/g, "\n\n").trim();
}

function bodyToText(msg) {
  const { plain, html } = extractText(msg.body);
  const raw = plain ?? (html ? stripHtml(html) : "");
  return stripQuoted(raw);
}

function fromAddress(headerValue) {
  const match = /<([^>]+)>/.exec(headerValue || "");
  return (match ? match[1] : headerValue || "").trim().toLowerCase();
}

async function classify(msg, selfAddress) {
  const from = fromAddress(msg.headers?.From);
  if (AUTOMATED_SENDER_RE.test(from)) return "automated-sender";

  // Fallback: check List-Id / List-Unsubscribe / Precedence via a cheap
  // header-only fetch (not included in notmuch's structured JSON output).
  try {
    const rawHeaders = await notmuchRawHeaders(`id:${msg.id}`);
    if (/^List-Id:/im.test(rawHeaders) || /^List-Unsubscribe:/im.test(rawHeaders)) {
      return "list-mail";
    }
    if (/^Precedence:\s*(bulk|list)/im.test(rawHeaders)) {
      return "bulk-category";
    }
  } catch {
    // If the header fetch fails, fall through to "keep" rather than
    // silently dropping a thread we couldn't classify.
  }
  return null;
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const self = (flags.self || "").toLowerCase();
  const input = await readStdin();
  const threadJson = JSON.parse(input);
  const messages = flattenMessages(threadJson);

  if (messages.length === 0) {
    console.error("No messages found in thread input");
    process.exit(1);
  }

  const subject = messages[0].headers?.Subject || "(no subject)";
  const participants = new Set();
  let wroteInThread = false;
  for (const msg of messages) {
    const from = fromAddress(msg.headers?.From);
    if (from) participants.add(from);
    if (self && from === self) wroteInThread = true;
  }

  // A thread you personally wrote in is never auto-filtered, whichever
  // message set the prefilter signal — matching Gmail's own documented
  // behavior ("the prefilter keeps every thread the owner wrote in,
  // whatever its labels"). Skip classification entirely in that case: it
  // also saves the header-fetch fallback's round trips.
  let prefilter = null;
  if (!wroteInThread) {
    // Classify using the newest message first: a thread you're actively in
    // usually hinges on the latest reply.
    for (let i = messages.length - 1; i >= 0 && !prefilter; i--) {
      prefilter = await classify(messages[i], self);
    }
  }

  const normalizedMessages = messages.map((msg) => ({
    id: msg.id,
    from: msg.headers?.From || "",
    to: msg.headers?.To || "",
    date: msg.headers?.Date || "",
    timestamp: msg.timestamp,
    text: bodyToText(msg),
  }));

  const record = {
    thread_id: flags["thread-id"] || null,
    subject,
    message_count: messages.length,
    participants: [...participants],
    wrote_in_thread: wroteInThread,
    prefilter,
    messages: normalizedMessages,
  };

  if (!prefilter) {
    const recent = normalizedMessages.slice(-MAX_MESSAGES_EXCERPTED);
    record.triage_request = {
      subject,
      participants: [...participants],
      excerpts: recent.map((m) => ({
        from: m.from,
        date: m.date,
        excerpt: m.text.slice(0, MAX_EXCERPT_CHARS),
      })),
      questions: {
        ingest:
          "Does this thread hold something worth remembering: a decision, a commitment or request in either direction, or news about people or projects? (true/false)",
        kind: "If ingest is true, what kind of mail is this: commitment, decision, relationship, project, scheduling, or routine?",
      },
    };
  }

  console.log(JSON.stringify(record, null, 2));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
