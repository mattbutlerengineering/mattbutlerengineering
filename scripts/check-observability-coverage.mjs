#!/usr/bin/env node

/**
 * Architecture fitness test: every deployable under `services/*` and `apps/*`
 * initialises the shared Sentry setup, and every service is covered by the
 * daily Sentry heartbeat. Decision: docs/adr/ADR-062-services-log-through-the-shared-logger-never-console.md
 * (§ Observability coverage).
 *
 * Rules:
 *   - sentry-init: the runtime entry (`src/index.ts` or `src/main.tsx`)
 *     imports `@mbe/sentry` or `@mbe/service-bootstrap` (its observability
 *     setup).
 *   - heartbeat: a service (`services/*` only) is named, as `"<dir>"` or
 *     `"<dir>-api"`, in `.github/workflows/sentry-heartbeat.yml` or in
 *     `scripts/sentry-heartbeat-targets.mjs`, the registry the workflow runs.
 *     Both files are read, never edited.
 *
 * A directory with no runtime entry (e.g. `apps/shell`) is listed as
 * `no check: not deployable-with-runtime`.
 *
 * Existing gaps live in `scripts/observability-coverage-allowlist.json` (per
 * rule, then target). A gap not in it fails; an entry that no longer matches
 * a real gap also fails, so the list only shrinks.
 *
 * Usage: node scripts/check-observability-coverage.mjs
 * Exit code: 0 when every rule passes or is allowlisted, 1 otherwise
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST_PATH = "scripts/observability-coverage-allowlist.json";
const WORKFLOW_PATH = ".github/workflows/sentry-heartbeat.yml";
const TARGETS_PATH = "scripts/sentry-heartbeat-targets.mjs";
const ENTRY_FILES = ["src/index.ts", "src/main.tsx"];
const SENTRY_IMPORT =
  /(?:\bimport\s+(?:[\s\S]*?\s+from\s+)?|\brequire\s*\()\s*["']@mbe\/(?:sentry|service-bootstrap)(?:\/[^"']*)?["']/;
const GROUPS = ["services", "apps"];

function readIfExists(path) {
  return existsSync(path) ? readFileSync(path, "utf-8") : "";
}

/** Strips JS/TS comments so quoted names in comments do not count as coverage. */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\\/])\/\/.*$/gm, "$1");
}

/** Splits `services/*` and `apps/*` into targets with a runtime entry and the rest. */
export function listTargets(root = DEFAULT_ROOT) {
  const targets = [];
  const noCheck = [];
  for (const group of GROUPS) {
    const groupDir = join(root, group);
    if (!existsSync(groupDir)) continue;
    const dirs = readdirSync(groupDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
      .map((entry) => entry.name)
      .sort();
    for (const name of dirs) {
      const id = `${group}/${name}`;
      const entry = ENTRY_FILES.find((file) => existsSync(join(root, id, file)));
      if (entry) targets.push({ id, name, group, entryPath: join(root, id, entry) });
      else noCheck.push(id);
    }
  }
  targets.sort((a, b) => a.id.localeCompare(b.id));
  return { targets, noCheck };
}

/** Raw findings against `root`, before the allowlist is applied. */
export function findObservabilityGaps(root = DEFAULT_ROOT) {
  const { targets, noCheck } = listTargets(root);
  const heartbeatText = stripComments(
    readIfExists(join(root, WORKFLOW_PATH)) + "\n" + readIfExists(join(root, TARGETS_PATH))
  );
  const findings = [];
  for (const target of targets) {
    const source = stripComments(readFileSync(target.entryPath, "utf-8"));
    if (!SENTRY_IMPORT.test(source)) {
      findings.push({
        target: target.id,
        rule: "sentry-init",
        message:
          "entry does not import the shared Sentry init (@mbe/sentry or @mbe/service-bootstrap)",
      });
    }
    const named = [target.name, `${target.name}-api`].some((n) =>
      new RegExp(`["'\`]${n}["'\`]`).test(heartbeatText)
    );
    if (target.group === "services" && !named) {
      findings.push({
        target: target.id,
        rule: "heartbeat",
        message: `"${target.name}" or "${target.name}-api" is not named in ${WORKFLOW_PATH} or ${TARGETS_PATH}`,
      });
    }
  }
  return { findings, noCheck };
}

/** Reads the ratchet allowlist (`{ rule: [target, ...] }`); absent means no known gaps. */
export function loadAllowlist(root = DEFAULT_ROOT) {
  const raw = readIfExists(join(root, ALLOWLIST_PATH));
  if (!raw) return {};
  const { _comment, ...rules } = JSON.parse(raw);
  return rules;
}

/** Splits findings into new violations and finds allowlist entries that no longer match. */
export function applyAllowlist(findings, allowlist) {
  const key = (rule, target) => `${rule}\u0000${target}`;
  const allowed = new Set(
    Object.entries(allowlist).flatMap(([rule, targets]) => targets.map((t) => key(rule, t)))
  );
  const matched = new Set(findings.map((f) => key(f.rule, f.target)));
  const newViolations = findings.filter((f) => !allowed.has(key(f.rule, f.target)));
  const staleEntries = Object.entries(allowlist).flatMap(([rule, targets]) =>
    targets.filter((t) => !matched.has(key(rule, t))).map((target) => ({ rule, target }))
  );
  return { newViolations, staleEntries };
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-observability-coverage.mjs");

if (isMain) {
  const { findings: raw, noCheck } = findObservabilityGaps();
  for (const id of noCheck) {
    process.stdout.write(`${id}: no check: not deployable-with-runtime\n`);
  }
  const { newViolations, staleEntries } = applyAllowlist(raw, loadAllowlist());

  const findings = [
    ...newViolations.map((v) => ({ ...v, kind: "violation" })),
    ...staleEntries.map((s) => ({ ...s, kind: "stale" })),
  ];

  process.exit(
    runCheck({
      name: "Observability coverage",
      findings,
      formatFinding: (f) =>
        f.kind === "violation"
          ? `${f.target}: [${f.rule}] ${f.message}`
          : `${f.target}: [${f.rule}] allowlist entry no longer matches a real gap — remove it`,
      passMessage:
        "PASS: Every deployable has Sentry init and heartbeat coverage or is allowlisted.",
      failMessage:
        "FAIL: Observability coverage check found issues.\n" +
        "Add the shared Sentry init / heartbeat target, or if the gap is pre-existing debt,\n" +
        `add it to ${ALLOWLIST_PATH} (per rule) and file a burn-down issue.\n` +
        "A stale allowlist entry means the gap is already fixed — delete the entry.",
    })
  );
}
