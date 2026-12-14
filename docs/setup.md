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

## Wiring the scheduled automation

Two more things we only found by actually doing it, neither obvious from the
docs:

- **Creating the host automation from an agent's own `automations` tool call
  fails** with `Requester-scoped automation can only use its owning
  conversation's workspace` when the job targets a *different* session (the
  owner-delegated worker `knowledge-automation` has you spawn via
  `sessions_spawn`). Create the job with the operator CLI instead —
  `openclaw automations add --session "session:<worker-key>" ...` — which
  isn't scoped to a calling conversation's workspace the same way.
- **The `plan`/`add` two-step only works within one turn.** `automations`
  requires calling `action: "plan"` with your job name(s), then `action:
  "add"` with a matching `position`, back to back in the same tool-calling
  turn — a plan declared in an earlier, separate `openclaw agent` invocation
  isn't recognized later. This doesn't apply when creating the job via the
  CLI directly (as above), only via an agent's own tool call.
- **`openclaw automations add` defaults to `delivery.mode: "announce"`**,
  which fails outright on a Gateway with multiple channels configured unless
  you pick one explicitly. Follow up with
  `openclaw automations edit <id> --no-deliver` unless you actually want the
  scribe's result pushed to a chat channel on every run.

Verify with a real run, not just job creation:
`openclaw automations run <id> --json`, then poll
`openclaw automations runs <id> --json` until its `status` is no longer
`running`/`pending`. Our first real scheduled run completed in ~2 minutes and
correctly replied `NO_REPLY` — it recognized the checkpoint from an earlier
manual test and had nothing new to ingest, with no duplication.

## Status

The read and normalize scripts, and the skill itself, are built and have
been run end-to-end against a real archive and a live Gateway — see
[plan.md](plan.md#live-test-findings-2026-12-14) for what that test found.
The scheduled OpenClaw automation is wired up and running (3x/weekday, see docs/setup.md).
