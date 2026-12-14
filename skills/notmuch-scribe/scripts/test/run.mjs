#!/usr/bin/env node
// Black-box tests for notmuch-normalize.mjs's deterministic prefilter logic,
// using synthetic fixtures so they run without live SSH/notmuch access.
// They do not exercise the List-Id/List-Unsubscribe header-fetch fallback
// (that path needs a real notmuch connection; it's covered by manually
// running the scripts against a real archive, see docs/setup.md).

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NORMALIZE = path.join(__dirname, "..", "notmuch-normalize.mjs");
const FIXTURES = path.join(__dirname, "fixtures");
const SELF = "owner@test.example";

function runNormalize(fixtureName) {
  return new Promise(async (resolve, reject) => {
    const input = await readFile(path.join(FIXTURES, fixtureName), "utf8");
    const child = spawn(
      "node",
      [NORMALIZE, "--thread-id", "test", "--self", SELF],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`exit ${code}: ${stderr}`));
      } else {
        resolve(JSON.parse(stdout));
      }
    });
    child.stdin.write(input);
    child.stdin.end();
  });
}

const cases = [
  {
    name: "automated sender is filtered",
    fixture: "automated-sender.json",
    check: (r) => r.prefilter === "automated-sender" && !r.triage_request,
  },
  {
    name: "clean thread survives prefilter and gets a triage_request",
    fixture: "clean-thread.json",
    check: (r) => r.prefilter === null && !!r.triage_request,
  },
  {
    name: "a thread the owner wrote in is never filtered, even when the newest message looks automated",
    fixture: "wrote-in-thread-override.json",
    check: (r) =>
      r.wrote_in_thread === true && r.prefilter === null && !!r.triage_request,
  },
];

let failed = 0;
for (const c of cases) {
  try {
    const result = await runNormalize(c.fixture);
    if (c.check(result)) {
      console.log(`ok   - ${c.name}`);
    } else {
      failed++;
      console.log(`FAIL - ${c.name}`);
      console.log(`       got: ${JSON.stringify({ prefilter: result.prefilter, wrote_in_thread: result.wrote_in_thread, has_triage_request: !!result.triage_request })}`);
    }
  } catch (err) {
    failed++;
    console.log(`FAIL - ${c.name} (error: ${err.message})`);
  }
}

if (failed > 0) {
  console.log(`\n${failed}/${cases.length} test(s) failed`);
  process.exit(1);
}
console.log(`\nAll ${cases.length} tests passed`);
