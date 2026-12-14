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
needs to reach a model.

## Status

The read and normalize scripts are built and tested against a real archive.
Not yet wired up: the `SKILL.md` that routes an agent through triage and
`knowledge_publish_batch`, and the scheduled OpenClaw automation. See
[plan.md](plan.md) for the rest of the build sequence.
