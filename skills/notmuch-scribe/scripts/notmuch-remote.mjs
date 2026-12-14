// Shared helper: run a fixed, trusted notmuch subcommand on a remote host over
// SSH, with an untrusted query/id argument passed base64-encoded so it is
// never interpreted by a remote shell. Mirrors the approach already used by
// this project's read-only NAS mail-search tooling.
//
// Configuration (environment variables):
//   NOTMUCH_SSH_HOST    - SSH host/alias to connect to (required)
//   NOTMUCH_CONFIG_PATH - remote path to the notmuch config file (required)

import { spawn } from "node:child_process";

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function b64(s) {
  return Buffer.from(s, "utf8").toString("base64");
}

function runSsh(remoteCommand) {
  return new Promise((resolve, reject) => {
    const host = requireEnv("NOTMUCH_SSH_HOST");
    const child = spawn("ssh", [host, remoteCommand], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`ssh exited ${code}: ${stderr.trim()}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

/**
 * Run `notmuch <subcommandAndFlags> -- <query>` on the configured remote
 * host. `subcommandAndFlags` is a fixed, trusted string built by this
 * script's own code (never derived from user/model input). `query` is
 * untrusted and crosses the SSH boundary base64-encoded.
 */
export async function notmuchQuery(subcommandAndFlags, query) {
  const cfg = requireEnv("NOTMUCH_CONFIG_PATH");
  const qB64 = b64(query);
  const remote =
    `q=$(printf %s '${qB64}' | base64 -d); ` +
    `env NOTMUCH_CONFIG=${cfg} notmuch ${subcommandAndFlags} -- "$q"`;
  return runSsh(remote);
}

/**
 * Fetch just the RFC 822 header block (everything up to the first blank
 * line) for a single message, without pulling its body/attachments across
 * the wire. Used for prefilter signals (List-Id, List-Unsubscribe,
 * Precedence) that notmuch's structured JSON output does not include.
 */
export async function notmuchRawHeaders(messageIdQuery) {
  const cfg = requireEnv("NOTMUCH_CONFIG_PATH");
  const qB64 = b64(messageIdQuery);
  const remote =
    `q=$(printf %s '${qB64}' | base64 -d); ` +
    `env NOTMUCH_CONFIG=${cfg} notmuch show --format=raw -- "$q" | ` +
    `awk '/^\\r?$/{exit} {print}'`;
  return runSsh(remote);
}

export async function checkConnection() {
  const host = requireEnv("NOTMUCH_SSH_HOST");
  const cfg = requireEnv("NOTMUCH_CONFIG_PATH");
  const remote = `env NOTMUCH_CONFIG=${cfg} notmuch --version`;
  const out = await runSsh(remote);
  return { host, config: cfg, notmuchVersion: out.trim() };
}
