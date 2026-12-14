# Setup

## Requirements

- An SSH host that can run `notmuch` commands against your archive (can be
  the same machine OpenClaw's Gateway runs on, or a separate NAS/mail host
  reachable over SSH — read-only access is enough; nothing here writes to
  the archive).
- Node.js (the scripts are plain `.mjs`, no dependencies).

## Configuration

Set these environment variables before running any script:

| Variable              | Meaning                                                        |
| --------------------- | --------------------------------------------------------------- |
| `NOTMUCH_SSH_HOST`    | SSH host/alias for the machine with notmuch access             |
| `NOTMUCH_CONFIG_PATH` | Remote path to the notmuch config file (`NOTMUCH_CONFIG=...`)  |

The SSH connection should use a dedicated, read-only user if possible — the
scripts never write, move, or delete mail, but least privilege is good
defense in depth.

## Try it

```bash
export NOTMUCH_SSH_HOST=your-mail-host
export NOTMUCH_CONFIG_PATH=/path/to/notmuch/config

node skills/notmuch-scribe/scripts/notmuch-read.mjs check

node skills/notmuch-scribe/scripts/notmuch-read.mjs list --since 2026-01-01 \
  | head -c 500

node skills/notmuch-scribe/scripts/notmuch-read.mjs thread --id <a-thread-id> \
  | node skills/notmuch-scribe/scripts/notmuch-normalize.mjs \
      --thread-id <a-thread-id> --self you@example.com
```

A normalized record with `"prefilter": null` and a `triage_request` block is
a candidate for ingestion into Knowledge; anything else (`automated-sender`,
`list-mail`, `bulk-category`) was filtered out deterministically and never
needs to reach a model. A thread the `--self` address wrote in anywhere is
always kept, regardless of what the prefilter would otherwise say.

## Run the test suite

```bash
node skills/notmuch-scribe/scripts/test/run.mjs
```

These are black-box tests against synthetic fixtures (no live SSH/notmuch
access needed) covering the prefilter logic, including the
thread-you-wrote-in override above. They don't cover the List-Id/
List-Unsubscribe header-fetch fallback, which needs a real notmuch
connection — that path is exercised by running the scripts against a real
archive instead (see "Try it" above).

## Running a manual test turn

The skill needs an agent turn with real Knowledge write access, which needs a
session the Gateway recognizes as a durable, owner-attributed chat. An
improvised `openclaw agent --session-key <anything>` session does not
qualify and every Knowledge tool call will fail with
`memory_audience_denied`. Create a real one first, as an operator:

```bash
openclaw gateway call sessions.create --admin \
  --params '{"agentId":"<agent-id>"}' --json
```

Pass the `key` it returns to `openclaw agent --session-key <key> --message-file ...`.
A single turn can be long-running (real ingestion involves several SSH round
trips, model calls, and Knowledge writes) — give it a generous `--timeout`,
and if it hits that limit mid-run, send a follow-up turn to the *same*
session key asking it to check what's already in Knowledge before continuing
(nothing here is safely re-runnable from scratch without checking first).

## Status

The read and normalize scripts, and the skill itself, are built and have
been run end-to-end against a real archive and a live Gateway — see
[plan.md](plan.md#live-test-findings-2026-12-14) for what that test found.
Not yet wired up: the scheduled OpenClaw automation (`knowledge-automation`).
