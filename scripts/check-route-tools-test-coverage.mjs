#!/usr/bin/env node

/**
 * Fails when a `services/*&#47;src/routes/*-tools.ts` file has no sibling
 * `*-tools.test.ts`.
 *
 * Every chat-tool file under a service's `routes/` directory follows the
 * same pairing (`gen-agent-guest-tools.ts` + `gen-agent-guest-tools.test.ts`,
 * `gen-agent-menu-tools.ts` + `gen-agent-menu-tools.test.ts`, and so on) —
 * except `gen-form-fill-tools.ts` didn't, until this check was added. It's
 * an exported, pure, dependency-free function (`proposeFormPatch`) that
 * shape-checks the model's form-fill proposals before they reach the
 * client, with nothing exercising it. The gap looked identical to every
 * covered file: no red test, no lint error, nothing — it would have taken a
 * live chat regression to notice. This check makes the pairing mechanical
 * instead of a convention someone has to remember.
 */

import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

import { root } from "./dep-graph-discovery.mjs";
import { runCheck } from "./lib/fitness-check.mjs";

// readdirSync's order is filesystem-dependent; sort explicitly for
// deterministic output (see #4001 in dep-graph-discovery.mjs).
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * `*-tools.ts` files with no sibling `*-tools.test.ts`, out of a flat list
 * of route file paths (as `listRouteFiles` produces).
 *
 * @param {string[]} routeFiles - relative paths, e.g. "services/agent/src/routes/foo-tools.ts"
 * @returns {string[]} missing-test tool files, sorted
 */
export function findMissingToolTests(routeFiles) {
  const present = new Set(routeFiles);
  return routeFiles
    .filter((f) => f.endsWith("-tools.ts"))
    .filter((f) => !present.has(f.replace(/\.ts$/, ".test.ts")))
    .sort();
}

/** @param {string} toolFile @returns {string} */
export function formatFinding(toolFile) {
  return `${toolFile} — no sibling ${toolFile.replace(/\.ts$/, ".test.ts")}`;
}

/**
 * Every `.ts` file directly under each service's `src/routes/` directory.
 *
 * @param {string} repoRoot
 * @returns {string[]} relative paths, e.g. "services/agent/src/routes/foo-tools.ts"
 */
export function listRouteFiles(repoRoot) {
  const servicesDir = join(repoRoot, "services");
  const files = [];
  for (const service of readdirSync(servicesDir).sort(byCodeUnit)) {
    const routesDir = join(servicesDir, service, "src", "routes");
    if (!existsSync(routesDir)) continue;
    for (const entry of readdirSync(routesDir).sort(byCodeUnit)) {
      if (entry.endsWith(".ts")) files.push(`services/${service}/src/routes/${entry}`);
    }
  }
  return files;
}

const FAIL_MESSAGE =
  "FAIL: a routes/*-tools.ts file has no sibling *-tools.test.ts.\n" +
  "Add the missing test file — see scripts/check-route-tools-test-coverage.mjs.";

/* c8 ignore start -- CLI entrypoint, exercised via repo-audit not unit tests */
const isMain = process.argv[1] && process.argv[1].endsWith("check-route-tools-test-coverage.mjs");

if (isMain) {
  const findings = findMissingToolTests(listRouteFiles(root));

  process.exit(
    runCheck({
      name: "route *-tools.ts test coverage",
      findings,
      formatFinding,
      passMessage: "PASS: Every routes/*-tools.ts file has a sibling *-tools.test.ts.",
      failMessage: FAIL_MESSAGE,
    })
  );
}
/* c8 ignore stop */
