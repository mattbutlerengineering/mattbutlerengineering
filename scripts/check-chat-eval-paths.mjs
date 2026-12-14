#!/usr/bin/env node

/**
 * Fails when a file that can change a chat prompt or tool definition is not
 * covered by the chat-eval gate (ADR-063, docs/adr/ADR-063-chat-prompt-and-tool-changes-are-always-eval-gated.md).
 *
 * In scope: non-test `services/agent/src/routes/gen-agent-*.ts`, plus
 * `gen-form-fill-tools.ts`, `gen-field-descriptors.ts`, `gen-stream.ts` and
 * `gen-provider.ts`. Each must match a pattern in
 * `services/agent/evals/chat/trigger-paths.json` (the list `chat-eval.yml`
 * mirrors, pinned by `scripts/__tests__/chat-eval-workflow.test.mjs`).
 *
 * Known gaps live in `scripts/chat-eval-paths-allowlist.json`, a ratchet: an
 * entry that is now covered (or whose file is gone) fails until removed.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { root } from "./dep-graph-discovery.mjs";
import { runCheck } from "./lib/fitness-check.mjs";

const ROUTES_DIR = "services/agent/src/routes";
const NAMED_FILES = [
  "gen-form-fill-tools.ts",
  "gen-field-descriptors.ts",
  "gen-stream.ts",
  "gen-provider.ts",
];

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @param {string} glob @returns {RegExp} `*` stays inside a segment, `**` crosses them */
export function globToRegExp(glob) {
  const source = glob
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^/]*")
    )
    .join(".*");
  return new RegExp(`^${source}$`);
}

/**
 * @param {{ files: string[], triggers: string[], allowlist: string[] }} input
 * @returns {{ uncovered: string[], staleAllowlist: string[] }}
 */
export function findChatEvalPathGaps({ files, triggers, allowlist }) {
  const patterns = triggers.map(globToRegExp);
  const covered = (file) => patterns.some((re) => re.test(file));
  const allowed = new Set(allowlist);
  const present = new Set(files);
  return {
    uncovered: files.filter((f) => !covered(f) && !allowed.has(f)).sort(byCodeUnit),
    staleAllowlist: allowlist.filter((f) => !present.has(f) || covered(f)).sort(byCodeUnit),
  };
}

/** @param {string} repoRoot @returns {string[]} repo-relative paths, sorted */
export function listChatEvalFiles(repoRoot) {
  const dir = join(repoRoot, ROUTES_DIR);
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir).filter(
    (f) => !f.endsWith(".test.ts") && (/^gen-agent-.+\.ts$/.test(f) || NAMED_FILES.includes(f))
  );
  return entries.sort(byCodeUnit).map((f) => `${ROUTES_DIR}/${f}`);
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/* c8 ignore start -- CLI entrypoint, exercised via repo-audit not unit tests */
const isMain = process.argv[1] && process.argv[1].endsWith("check-chat-eval-paths.mjs");

if (isMain) {
  const triggers = readJson(join(root, "services/agent/evals/chat/trigger-paths.json")).paths;
  const allowlist = readJson(join(root, "scripts/chat-eval-paths-allowlist.json")).files;
  const { uncovered, staleAllowlist } = findChatEvalPathGaps({
    files: listChatEvalFiles(root),
    triggers,
    allowlist,
  });
  const findings = [
    ...uncovered.map((f) => `${f} — not in trigger-paths.json; add it there and to chat-eval.yml`),
    ...staleAllowlist.map(
      (f) =>
        `${f} — allowlist entry is covered or gone; remove it from chat-eval-paths-allowlist.json`
    ),
  ];
  process.exit(
    runCheck({
      name: "chat-eval path coverage",
      findings,
      formatFinding: (line) => line,
      passMessage: "PASS: Every chat prompt and tool file is covered by the chat-eval gate.",
      failMessage:
        "FAIL: chat-eval gate coverage (ADR-063, see scripts/check-chat-eval-paths.mjs):",
    })
  );
}
/* c8 ignore stop */
