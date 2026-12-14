---
name: notmuch-scribe
description: Incrementally ingest a notmuch-indexed mail archive into OpenClaw's Knowledge plugin, following the same canonical-source-identity and snapshot-manifest contract as the bundled knowledge-source-ingest skill's Gmail and Slack adapters. Read-only against the archive.
---

# Notmuch Scribe

Brings a self-hosted [notmuch](https://notmuchmail.org/) mail archive into
Knowledge, the way the bundled "Learn from Mail" scribe does for Gmail
through Composio — for your own archive instead. This skill is an adapter:
the canonical-source, manifest, and publication conventions it follows come
from OpenClaw's own `knowledge-source-ingest` skill (ships with the Knowledge
plugin). Read that skill's `references/sources.md`,
`references/source-manifest.md`, `references/publish.md`, and
`references/recovery.md` first — they are not duplicated here.

## What this skill adds

- `scripts/notmuch-read.mjs` — lists and fetches threads from a notmuch
  archive over SSH, read-only, with queries passed base64-encoded so a remote
  shell never interprets them.
- `scripts/notmuch-normalize.mjs` — flattens a thread's MIME tree to plain
  text, strips quoted replies, and applies a deterministic prefilter
  (`automated-sender`, `list-mail`, `bulk-category`, or `null` to keep). A
  thread the configured `--self` address wrote in anywhere is never
  filtered, whatever its other messages look like. Anything not filtered
  out gets a `triage_request`: a short excerpt and two questions (worth
  remembering? what kind?) for the agent's decision model.
- `scripts/find-knowledge-source-ingest.mjs` — locates the installed
  Knowledge plugin's `knowledge-source-ingest` skill directory, so the rest
  of this skill never has to hardcode or guess an install-specific path.

Everything after normalization — the manifest, diffing, and publication —
uses `knowledge-source-ingest`'s own generic `scripts/source-manifest.mjs`
and `knowledge_publish_batch`. This skill does not reimplement them. Run
`node scripts/find-knowledge-source-ingest.mjs` to get its installed
directory's full path (same install that provides
`gmail-read.mjs`/`slack-read-normalize.mjs`) — don't guess the path or
search for it yourself; a live test run showed that goes badly. It checks
`KNOWLEDGE_SOURCE_INGEST_DIR` first if that's set, then resolves it from the
installed `openclaw` binary. Call its `source-manifest.mjs` by the full path
this prints.

## Contract

Same as `knowledge-source-ingest`'s contract, applied to this source:

- Source key: `notmuch:<account>/<thread-id>` — a stable identity, never a
  display name.
- One canonical `source` page per account (`source_role: canonical`,
  `provider: notmuch`, `source_key: notmuch:<account>`), reused on every run.
- Each bounded run preserves a generated manifest as a `source` page with
  `source_role: snapshot`: exact coverage, observation time, manifest hash,
  item count, completeness, watermark. Title it
  `Notmuch snapshot · <subject> · <date>` — the subject, not the raw thread
  ID, so it reads the same way the derived email page does
  (`Email · <subject> · <date>`). Keep the thread ID and full source key in
  the page's structured fields, not the title: a human browsing Knowledge
  should never need to decode a notmuch thread ID to tell two snapshots
  apart.
- Email addresses are matched to person pages via an `email:<address>` alias
  and are never written into page prose.
- No scheduler, connector daemon, or plugin-owned ingestion job is created
  here: this is an authorized agent-run workflow, scheduled the same way
  OpenClaw's own scribes are — via `knowledge-automation`.

## Procedure

1. Configure `NOTMUCH_SSH_HOST` and `NOTMUCH_CONFIG_PATH` (see
   [docs/setup.md](../../docs/setup.md) at the repo root). Run
   `node scripts/notmuch-read.mjs check` to confirm connectivity.
2. Inspect `knowledge_status` and search Knowledge for the canonical
   `notmuch:<account>` source page and any prior snapshot pages, same as
   step 1 of `knowledge-source-ingest`'s procedure.
3. List candidates since the last watermark (or the run's configured start
   date on a first run):

   ```
   node scripts/notmuch-read.mjs list --since <YYYY-MM-DD> \
     [--query "<extra notmuch query>"]
   ```

4. For each candidate thread, fetch and normalize:

   ```
   node scripts/notmuch-read.mjs thread --id <thread-id> \
     | node scripts/notmuch-normalize.mjs --thread-id <thread-id> --self <your-address>
   ```

   A `prefilter` other than `null` is skipped with that reason, without
   reading further — this mirrors the Gmail adapter's prefilter step, except
   the reason here is decided locally from headers (no API round trip other
   than a bounded, headers-only fetch for the List-Id/List-Unsubscribe
   fallback case).
5. For each surviving `triage_request`, call `decision_evaluate` with its
   `questions` unchanged if the agent has that tool; otherwise decide
   yourself using the same criteria (a decision, commitment, or news about
   people/projects is worth ingesting; routine mail is not). Record the
   outcome.
6. For threads decided `ingest`, run `source-manifest.mjs snapshot` (at the
   path `scripts/find-knowledge-source-ingest.mjs` printed, under its own
   `scripts/`) over the normalized messages, then `source-manifest.mjs plan`
   against prior snapshots for the same source key, then route the kept
   content through `knowledge-ingest`
   (`knowledge-entities` for people/company/project enrichment), following
   `knowledge-source-ingest`'s own publication conventions exactly.
7. Publish the snapshot page, then read back the canonical page, snapshot
   page, attachment, and derived records to verify.

## Checkpoint

Keep a `Knowledge scribe checkpoint · notmuch-scribe` note page, one per
account: `Start: YYYY-MM-DD`, `Account: <address>`, `Listed through: <RFC
3339 time>`, then one line per processed thread:
`<thread-id> · messages <count> · newest <YYYY-MM-DD> · <outcome>`. Drop a
thread's line once its newest message is 90 days old. A thread whose line
already shows the same message count is unchanged and can be skipped without
refetching.

## Running it unattended (scribe runs)

See [references/scribe-run.md](references/scribe-run.md) for the full
unattended procedure: batching, failure handling, and the exact checkpoint
format — written for a scheduled run where nobody is watching the turn.
