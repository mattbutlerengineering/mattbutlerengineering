#!/usr/bin/env node

/**
 * Architecture fitness test: every `pathname.startsWith(...)` call in
 * `infrastructure/worker` is boundary-safe.
 *
 * A bare prefix check — `pathname.startsWith(prefix)` — matches any path that
 * merely starts with those characters, not just a path under that route: it
 * treats `/dashboards` as inside `/dashboard`, and a rate-limit rule for
 * `/api` as covering `/apiary`. Two separate PRs fixed this exact defect in
 * two different worker files with no guard added against a third occurrence:
 *
 *   - `edge-router.js`: `url.pathname.startsWith("/dashboard")` redirected
 *     `/dashboards` as if it were the legacy `/dashboard` route (#13329).
 *   - `rate-limiter.js`: `pathname.startsWith(rule.pattern)` rate-limited
 *     `/apiary` under the `/api` rule (#13334).
 *
 * Both fixes paired the `.startsWith(...)` call with either an exact
 * `pathname === ...` alternative, or an argument that itself ends in `/` (a
 * literal or a template literal whose static tail is `/`), so the match can
 * never land mid-segment. This check requires one of those two shapes for
 * every `pathname`-receiver `.startsWith(...)` call in
 * `infrastructure/worker/*.js` (excluding `*.test.js`).
 *
 * Usage: node scripts/check-edge-worker-prefix-boundary.mjs
 * Exit code: 0 when every pathname.startsWith(...) call is boundary-safe, 1 otherwise
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORKER_DIR = "infrastructure/worker";

/** A `.startsWith(...)` call whose receiver contains `pathname` (e.g. `pathname`, `url.pathname`). */
const PATHNAME_START_WITH = /([\w.]*pathname[\w.]*)\s*\.\s*startsWith\(([^)]*)\)/gi;

/** True when `prefix` (text up to the match) leaves us inside a `//` line comment. */
function isCommentedOut(line, matchIndex) {
  const commentAt = line.indexOf("//");
  return commentAt !== -1 && commentAt < matchIndex;
}

/** True when `arg` is a quoted literal or a template literal whose static tail ends in `/`. */
function argumentEndsInSlash(arg) {
  const trimmed = arg.trim();
  const quoted = trimmed.match(/^(["'`])((?:\\.|(?!\1).)*)\1$/);
  if (!quoted) return false;
  return quoted[2].endsWith("/");
}

/**
 * Pure scan of one file's text — returns findings, never logs or exits.
 *
 * @param {string} text
 * @returns {{ line: number, message: string }[]}
 */
export function scanContent(text) {
  const findings = [];
  const lines = text.split("\n");

  lines.forEach((line, index) => {
    for (const match of line.matchAll(PATHNAME_START_WITH)) {
      if (isCommentedOut(line, match.index)) continue;

      const arg = match[2];
      if (argumentEndsInSlash(arg)) continue;
      if (/===/.test(line)) continue;

      findings.push({
        line: index + 1,
        message:
          `boundary-unsafe \`${match[1]}.startsWith(${arg.trim()})\` — pair it with an exact ` +
          "`pathname === ...` check, or make the argument a literal/template ending in `/`, " +
          "so a sibling path that merely shares the prefix (e.g. /dashboards vs /dashboard) " +
          "cannot match (#13329, #13334)",
      });
    }
  });

  return findings;
}

/** Scans every non-test `.js` file in `<root>/infrastructure/worker`. */
export function findPrefixBoundaryFindings(root = DEFAULT_ROOT) {
  const dir = join(root, WORKER_DIR);
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".js") && !file.endsWith(".test.js"))
    .sort();

  const findings = files.flatMap((file) =>
    scanContent(readFileSync(join(dir, file), "utf-8")).map((finding) => ({
      file: `${WORKER_DIR}/${file}`,
      ...finding,
    }))
  );

  return { files, findings };
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-edge-worker-prefix-boundary.mjs");

if (isMain) {
  const { findings } = findPrefixBoundaryFindings();

  const exitCode = runCheck({
    name: "edge worker pathname.startsWith(...) calls are boundary-safe",
    findings,
    formatFinding: (finding) => `${finding.file}:${finding.line}: ${finding.message}`,
    passMessage:
      "PASS: Every pathname.startsWith(...) call in infrastructure/worker is boundary-safe.",
    failMessage:
      "FAIL: Some infrastructure/worker pathname.startsWith(...) calls are boundary-unsafe.\n" +
      "A bare prefix check matches any sibling path that merely starts with the same\n" +
      "characters (/dashboards as /dashboard, /apiary as /api) — see #13329, #13334.",
  });
  process.exit(exitCode);
}
