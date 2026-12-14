#!/usr/bin/env node
// Read-only CLI for pulling candidate mail threads out of a notmuch archive,
// modeled on OpenClaw's own gmail-read.mjs (part of the bundled
// knowledge-source-ingest skill): a cheap `list` step to find what's new
// since a watermark, then a `thread` step to fetch full content only for
// threads worth looking at.
//
// Usage:
//   notmuch-read.mjs check
//   notmuch-read.mjs list --since YYYY-MM-DD [--query "<extra notmuch query>"]
//   notmuch-read.mjs thread --id <thread-id>
//   notmuch-read.mjs headers --message-id <message-id>
//
// Configuration: see notmuch-remote.mjs (NOTMUCH_SSH_HOST, NOTMUCH_CONFIG_PATH).

import {
  notmuchQuery,
  notmuchRawHeaders,
  checkConnection,
} from "./notmuch-remote.mjs";

function parseArgs(argv) {
  const [mode, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith("--")) {
      const key = rest[i].slice(2);
      const value =
        rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : true;
      flags[key] = value;
    }
  }
  return { mode, flags };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function main() {
  const { mode, flags } = parseArgs(process.argv.slice(2));

  if (mode === "check") {
    const info = await checkConnection();
    console.log(JSON.stringify(info, null, 2));
    return;
  }

  if (mode === "list") {
    if (!flags.since) fail("list requires --since YYYY-MM-DD");
    let query = `date:${flags.since}..today`;
    if (flags.query) query += ` and (${flags.query})`;
    const out = await notmuchQuery("search --output=summary --format=json", query);
    // notmuch emits a JSON array already; pass it through as-is so callers
    // can pipe straight into normalize.
    process.stdout.write(out);
    return;
  }

  if (mode === "thread") {
    if (!flags.id) fail("thread requires --id <thread-id>");
    const out = await notmuchQuery(
      "show --format=json",
      `thread:${flags.id}`,
    );
    process.stdout.write(out);
    return;
  }

  if (mode === "headers") {
    if (!flags["message-id"]) fail("headers requires --message-id <id>");
    const out = await notmuchRawHeaders(`id:${flags["message-id"]}`);
    process.stdout.write(out);
    return;
  }

  fail(
    "Usage: notmuch-read.mjs <check|list|thread|headers> [--since DATE] [--query Q] [--id THREAD] [--message-id ID]",
  );
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
