#!/usr/bin/env node
// Locate the installed OpenClaw Knowledge plugin's bundled
// `knowledge-source-ingest` skill directory, so this skill can call its
// generic scripts/source-manifest.mjs without a hardcoded, install-specific
// path. A live test run showed an agent given no concrete path simply gave
// up ("couldn't locate the required reference files at the expected
// paths") rather than searching for it — this exists so neither an agent
// nor a person has to guess.
//
// Resolution order:
//   1. KNOWLEDGE_SOURCE_INGEST_DIR env var, if set (explicit override).
//   2. `openclaw skills info knowledge-source-ingest --json`'s `baseDir`.
//      This is the authoritative source: it comes from OpenClaw's own skill
//      inventory, not from guessing at install layout. Earlier versions of
//      this script walked up from `which openclaw`'s resolved binary, which
//      is unreliable on a machine with more than one OpenClaw install on
//      disk — confirmed the hard way: on a host with both a stale
//      npm-global package and the actual running git-install release,
//      `which openclaw` resolved to the stale copy (missing the Gmail
//      adapter entirely), while `openclaw skills info` correctly named the
//      git-install release actually in use.
//   3. Fallback for older OpenClaw versions without `skills info --json`:
//      resolve the `openclaw` binary on PATH, follow its symlink chain, and
//      look for dist/extensions/knowledge/skills/knowledge-source-ingest
//      relative to that release root, then the common npm-global layout.
//      Treat this path as last-resort only — see the caveat above.
//
// Usage: node find-knowledge-source-ingest.mjs
// Prints the resolved directory to stdout, or exits 1 with an explanation.

import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

const REL_SKILL_PATH = path.join(
  "dist",
  "extensions",
  "knowledge",
  "skills",
  "knowledge-source-ingest",
);

function tryDir(dir) {
  return dir && existsSync(path.join(dir, "SKILL.md")) ? dir : null;
}

function fromEnv() {
  const envDir = process.env.KNOWLEDGE_SOURCE_INGEST_DIR;
  return envDir ? tryDir(envDir) : null;
}

function fromSkillsInfo() {
  try {
    const out = execFileSync(
      "openclaw",
      ["skills", "info", "knowledge-source-ingest", "--json"],
      { encoding: "utf8" },
    );
    const parsed = JSON.parse(out);
    return tryDir(parsed.baseDir);
  } catch {
    // Older OpenClaw without `skills info --json`, or the skill isn't
    // installed under that exact name — fall through to the next strategy.
    return null;
  }
}

function fromOpenclawBinary() {
  try {
    const which = execFileSync("which", ["openclaw"], { encoding: "utf8" }).trim();
    if (!which) return null;
    const real = realpathSync(which);
    // Walk upward from the resolved binary looking for a directory that
    // contains the expected relative skill path (covers both git-install
    // release layouts and npm-global package layouts without assuming
    // which one is in use). Can resolve the wrong install if more than one
    // exists on disk — see the module comment above.
    let dir = path.dirname(real);
    for (let i = 0; i < 6; i++) {
      const candidate = path.join(dir, REL_SKILL_PATH);
      if (tryDir(candidate)) return candidate;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // `which` failing, or no symlink to resolve, just means this strategy
    // found nothing — fall through to the next one.
  }
  return null;
}

function fromNpmGlobalRoot() {
  try {
    const root = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
    return tryDir(path.join(root, "openclaw", REL_SKILL_PATH));
  } catch {
    return null;
  }
}

const found =
  fromEnv() || fromSkillsInfo() || fromOpenclawBinary() || fromNpmGlobalRoot();

if (!found) {
  console.error(
    "Could not locate the installed knowledge-source-ingest skill directory. " +
      "Set KNOWLEDGE_SOURCE_INGEST_DIR to its path explicitly (the directory " +
      "containing its SKILL.md and scripts/source-manifest.mjs).",
  );
  process.exit(1);
}

console.log(found);
