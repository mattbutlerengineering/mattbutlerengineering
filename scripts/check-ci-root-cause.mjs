#!/usr/bin/env node
/**
 * Report whether a PR meets ADR-082 (CI fixes name a root cause and a guard).
 * Usage: node scripts/check-ci-root-cause.mjs --pr <N>
 * Exit 0 = met or not a CI fix, 1 = not met, 2 = usage error.
 */
import { execFileSync } from "node:child_process";
import { makeCiRootCauseReaders, readCiRootCause } from "./lib/ci-root-cause-evidence.mjs";

const gh = (args) => execFileSync("gh", args, { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });

const [flag, pr] = process.argv.slice(2);
if (flag !== "--pr" || !/^\d+$/.test(pr ?? "")) {
  process.stderr.write("Usage: check-ci-root-cause.mjs --pr <N>\n");
  process.exit(2);
}
const raw = JSON.parse(gh(["api", `repos/{owner}/{repo}/pulls/${pr}`]));
const view = { title: raw.title, body: raw.body, labels: raw.labels.map((l) => l.name) };
const decision = readCiRootCause(view, pr, makeCiRootCauseReaders(gh));
process.stdout.write(`${decision.ok ? "PASS" : "FAIL"}: ${decision.reason}\n`);
process.exitCode = decision.ok ? 0 : 1;
