# Design plan

## Background

OpenClaw's Knowledge plugin ships five built-in "scribes" (Knowledge
Consolidation, Learn from chat history, Learn from Granola, Learn from Mail,
Learn from Slack), visible as tiles on the Scribes tab in the Control UI.
These tiles are a fixed catalog in the UI itself — there is no plugin
extension point that lets a third party register a new tile. "Learn from
Mail" is not special under the hood: it's the bundled, generic
`knowledge-source-ingest` skill (ships with the Knowledge plugin) run with a
Gmail-specific pair of scripts, `gmail-read.mjs` and `gmail-normalize.mjs`.

That skill's own docs describe it as a workflow for "bounded, enumerable
sources" — chat channels, feeds, mailboxes — and are explicit that it is "an
authorized agent-run workflow," not a scheduler, connector daemon, or
plugin-owned ingestion job. Scheduling comes from an ordinary OpenClaw
automation (cron-triggered session) that runs a fixed prompt, the same
mechanism `knowledge-automation` sets up for the built-in scribes.

So: we can't add a tile to the Scribes tab without forking OpenClaw, but we
don't need to. The same generic plumbing (manifests, diffing,
`knowledge_publish_batch`) is available to any agent turn.

## How the Gmail adapter works (our template)

- **Read step** (`gmail-read.mjs`): a thin CLI wrapper exposing `check`
  (confirm auth), `list --after <epoch>` (thread IDs/snippets since a
  watermark, with provider-side prefiltering baked into the list query), and
  `threads --id ...` (full message bodies per thread, paginated).
- **Normalize step** (`gmail-normalize.mjs`): parses MIME/HTML into plain
  text, strips quoted replies, applies a deterministic prefilter (mailing
  list, automated sender, bulk category, calendar notice, spam/trash — or
  keep), and for anything not filtered out, builds a small triage request:
  subject, labels, and short excerpts of the last few messages, asking two
  questions — `ingest` (worth remembering: a decision, commitment, or news) and
  `kind` (what sort of mail it is).
- **Everything after that is generic**: a deterministic manifest (item IDs +
  content hashes) is diffed against the prior snapshot to find
  added/changed/deleted items, and kept items are published via
  `knowledge_publish_batch` under a source key of the form
  `<provider>:<account>/<item-id>`.

## Target design

Mirror that shape for notmuch:

- **`notmuch-read`**: query a notmuch-indexed archive (local or over SSH) for
  threads touched since a watermark date, then fetch full thread content
  (headers + bodies) for the candidate set. Same two-phase split as
  `gmail-read.mjs`: cheap list, then fetch only what's needed.
- **`notmuch-normalize`**: strip quoted replies, apply a deterministic
  prefilter — reusing any existing notmuch tags that already mark
  mailing-list or bulk mail, plus `List-Id`/`List-Unsubscribe` headers and
  `no-reply`-style senders as a fallback — and emit the same `ingest`/`kind`
  triage-request shape the Gmail adapter uses.
- **Source key**: `notmuch:<account>/<thread-id>`, thread-level granularity
  (notmuch already threads consistently, so no need to go per-message).
- **Checkpoint**: a dedicated Knowledge page, one per configured
  account/mailbox, recording the newest processed thread and its outcome —
  same pattern as the built-in scribes' `Knowledge scribe checkpoint · ...`
  pages.

## Open questions / risks

1. **Backfill vs. forward-only.** A real archive can be very large. Each
   non-filtered thread costs a triage (decision-model) call, so an unbounded
   first run is expensive and slow. Default to forward-only from the day the
   scribe is first run; treat a historical backfill as a separate,
   explicitly-invoked, rate-limited job with its own date-range batching —
   never an implicit side effect of normal setup.
2. **Permissions.** A scheduled run needs an OpenClaw automation created by a
   Gateway administrator, targeting a model/account whose tool policy
   actually allows the Knowledge write tools (`knowledge_publish_batch` and
   friends) — the same constraint OpenClaw's own docs flag for every
   built-in scribe.
3. **Cost.** Pick a cheap/fast model for the per-thread triage step; it runs
   far more often than the eventual knowledge-writing step.
4. **Granularity.** Confirm thread-level (not per-message) is right for the
   target archive's threading quality before committing to the source-key
   scheme.
5. **Privacy.** Email addresses should never be written into page prose —
   match people via an `email:<address>` alias the way the Gmail adapter
   does, not literal addresses in generated text.

## Live test findings (2026-12-14)

Ran the skill end-to-end against a real archive and a live Gateway, on two
real threads that survived the deterministic prefilter. Both findings below
are from that run, not speculation.

1. **A session needs a real "durable chat type" to get Knowledge write
   access at all.** An ad-hoc `openclaw agent --session-key <made-up-key>`
   session resolves no memory audience — the Gateway logs
   `memory_audience_denied: root session <key> has no durable chat type` —
   so every Knowledge tool call fails. `openclaw agent exec` does stamp a
   usable chat type, but by default runs against temporary, throwaway state,
   not the Gateway's real persistent Knowledge store. The combination that
   actually worked: create a real operator-owned session first
   (`openclaw gateway call sessions.create --admin --params '{"agentId":"<agent-id>"}'`,
   which stamps `chatType: "direct"`), then pass its returned `key` to
   `openclaw agent --session-key <key> --message-file ...`. This hits the
   live Gateway's real state with legitimate owner-attributed access. Any
   future scheduled automation needs this same session shape, not an
   improvised session key.
2. **The decision model's `probability` and `kind` answers can disagree.**
   One of the two test threads (an internal company newsletter digest) came
   back from triage with `kind: routine` but `ingest probability: 0.99`. Our
   scribe-run procedure's rule — "a probability of at least 0.5 means
   ingest, regardless" — took the probability literally and ingested a
   thread its own `kind` answer called routine. This is a real gap, not a
   hypothetical one: a production run would need either a rule that treats
   `kind: routine` as an override regardless of probability, or a triage
   prompt that's pushed to keep the two fields consistent. Worth fixing
   before any scheduled automation runs unattended.
3. Everything else behaved as designed: the automated-sender and list-mail
   prefilters fired correctly with no model involved, the genuinely
   survived thread (a model-release announcement) was triaged and ingested
   correctly, both ingested threads got a canonical source page, a snapshot
   page, an email page, and a claim, structural verification passed, and no
   email address appeared in any page prose (only in the structured
   `source_key` field, which is the same place Gmail's own adapter puts it).

## Correction (2026-12-14): the path resolver had a real bug

[openclaw/openclaw#222419](https://github.com/openclaw/openclaw/issues/222419)
got an automated review pointing at `openclaw skills info <name> --json`'s
`baseDir` field as the authoritative way to locate an installed skill — and
checking it against our own `find-knowledge-source-ingest.mjs` surfaced a
real, reproducible bug, not a hypothetical one: on this machine, `which
openclaw` resolves to a stale npm-global package (missing the Gmail adapter
entirely), while the actually-running install is a separate git-install
release. Our resolver's "walk up from `which openclaw`" strategy silently
returned the wrong one. Fixed by making `openclaw skills info
knowledge-source-ingest --json` the primary resolution strategy, with the
old binary-walking approach kept only as a last-resort fallback for older
OpenClaw versions without that command. A machine with more than one
OpenClaw install on disk is exactly the kind of thing a resolver like this
needs to get right, and the first version didn't.

## Build sequence

1. Read-only query script: list and fetch notmuch threads as JSON, tested
   against a handful of real threads before anything else is built.
2. Normalize script: body/quote parsing, prefilter, triage-request shape.
3. Manual end-to-end test: a small batch through manifest/diff and
   `knowledge_publish_batch`, checking that published claims read back
   correctly.
4. `SKILL.md` + a scribe-run reference, closely mirroring
   `knowledge-source-ingest`'s own Gmail section.
5. Wire a cron-triggered OpenClaw automation running a fixed prompt in a
   dedicated session — conservative defaults (last 7 days, forward-only),
   same cadence class as Learn from Mail (a few times a day).
6. Only once that's stable, consider a bounded, explicitly-approved
   historical backfill in date-range batches.
