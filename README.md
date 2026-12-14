# openclaw-notmuch-scribe

An [OpenClaw](https://github.com/openclaw/openclaw) workspace skill that brings
a [notmuch](https://notmuchmail.org/)-indexed mail archive into the
[Knowledge plugin](https://docs.openclaw.ai/plugins/knowledge), the same way
OpenClaw's built-in "Learn from Mail" scribe does for Gmail through Composio
— but for a self-hosted notmuch archive instead.

**Status: early build.** The read/normalize scripts
(`skills/notmuch-scribe/scripts/`) are working and tested against a real
archive. The skill (`skills/notmuch-scribe/SKILL.md`) is drafted and routes
an agent through triage and publication using OpenClaw's own
`knowledge-source-ingest` conventions, but has not yet been run end-to-end
through an actual OpenClaw agent turn or wired into a scheduled automation.
See [docs/plan.md](docs/plan.md) for the full design and open questions.

## Why

OpenClaw ships scribes for Gmail (via Composio), Slack, Granola meetings, and
your own conversation/memory history, but nothing for a self-hosted mail
archive — IMAP, mbox, or notmuch. There's also no plugin extension point that
lets a third party add a new tile to the Scribes tab: "Learn from Mail" is
just the bundled `knowledge-source-ingest` skill run with Gmail-specific
read/normalize scripts. This project follows that same pattern for notmuch,
as an installable workspace skill rather than a fork of OpenClaw itself.

## Scope

- **In scope:** a `notmuch-read` / `notmuch-normalize` script pair (modeled on
  OpenClaw's own `gmail-read.mjs` / `gmail-normalize.mjs`), a `SKILL.md` that
  routes an agent through triage and publication using OpenClaw's existing
  `knowledge-source-ingest` conventions, and setup docs for wiring it into a
  scheduled OpenClaw automation.
- **Out of scope (for now):** a generic pluggable mail-backend abstraction
  (IMAP, mbox, etc.) — this targets notmuch specifically. A clean adapter
  boundary may make room for other backends later, but none are built here.
- **Assumes:** a notmuch-indexed archive reachable over SSH (or locally) with
  read-only access, and a running OpenClaw gateway with the Knowledge plugin
  enabled.

## License

[MIT](LICENSE)
