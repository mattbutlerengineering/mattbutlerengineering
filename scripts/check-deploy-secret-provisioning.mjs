#!/usr/bin/env node
/**
 * check-deploy-secret-provisioning.mjs — regression guard for #4064.
 *
 * PR #4026 (#4018) added `UNSUBSCRIBE_TOKEN_SECRET`, a secret that
 * `services/reservations/src/config/unsubscribe-token.ts` throws on when
 * missing in production, but never wired it into either deploy path
 * (`.github/workflows/deploy-services.yml`'s doctl upsert, or
 * `infrastructure/pulumi/index.ts`'s `secretEnv` call) — mirroring
 * `MANAGE_TOKEN_SECRET`'s code half without its deploy half. That broke
 * `reservations-api` on every deploy until fixed.
 *
 * This scans `services/users/src`, `services/reservations/src`, and
 * `services/agent/src` for any secret a module throws on when absent in
 * production, and asserts it's provisioned in BOTH deploy paths — so the next
 * config of this shape fails a test instead of a production deploy.
 *
 * Usage: node scripts/check-deploy-secret-provisioning.mjs
 * Exit code: 0 if every required-in-production secret is provisioned in both
 * deploy paths, 1 otherwise. Wired into `pnpm repo-audit` (#4628) — before
 * that, this ran only as a vitest assertion, unlike every other repo-audit
 * check, so a regression would have failed `pnpm test` but not CI's
 * Architecture Audit job the way its siblings do.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { findProductionThrowSecretNames } from "./lib/production-throw-scan.mjs";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const IGNORED_DIRS = new Set(["generated", "__tests__", "node_modules", "dist"]);

/** Service source directories scanned for required-in-production secrets. */
export const SERVICE_SRC_DIRS = [
  "services/users/src",
  "services/reservations/src",
  "services/agent/src",
];

function listSourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...listSourceFiles(full));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts") && !entry.endsWith(".d.ts")) {
      files.push({ full, name: entry });
    }
  }
  return files;
}

/**
 * Recursively scans every non-test `.ts` file in `configDir` (skipping
 * `generated/` and `__tests__/`) for `throw new Error(...)` statements
 * reachable under a production-environment guard (e.g. what
 * `getManageTokenConfig` / `getUnsubscribeTokenConfig` do), and returns the
 * distinct secret names referenced in those throws — detected via AST
 * structure, not by matching a specific message phrase (#4067).
 *
 * @param {string} configDir - absolute path to a service src or config directory
 * @returns {string[]}
 */
export function findRequiredProductionSecrets(configDir) {
  const names = new Set();
  for (const { full, name } of listSourceFiles(configDir)) {
    const source = readFileSync(full, "utf8");
    for (const secretName of findProductionThrowSecretNames(source, name)) {
      names.add(secretName);
    }
  }
  return [...names];
}

/**
 * Secrets `packages/service-bootstrap/src/validate-startup-config.ts` requires
 * in production for every service. They are not under the reservations config
 * dir, so `findRequiredProductionSecrets` never sees them.
 */
export const SERVICE_BOOTSTRAP_REQUIRED_SECRETS = ["SENTRY_DSN"];

/**
 * Per-service provisioning: the workflow holds one GitHub secret per service
 * (`secrets.<name>_<SERVICE>`), each upserted into the app spec under the
 * shared key `<name>` (`"key":"<name>","value":strenv(<name>_<SERVICE>)`).
 * Returns null when the workflow has no per-service secrets for `name`.
 */
function isPerServiceMapped(name, workflowSource) {
  const suffixes = new Set(
    [...workflowSource.matchAll(new RegExp(`secrets\\.${name}_([A-Z0-9_]+)`, "g"))].map((m) => m[1])
  );
  if (suffixes.size === 0) return null;
  return [...suffixes].every(
    (suffix) =>
      workflowSource.includes(`${name}_${suffix}: \${{ secrets.${name}_${suffix} }}`) &&
      workflowSource.includes(`"key":"${name}","value":strenv(${name}_${suffix})`)
  );
}

/**
 * True when `name` is validated by the fail-closed `Require deploy secrets`
 * step (`scripts/require-deploy-secrets.mjs`), passed through from
 * `secrets.<name>`, upserted via `strenv(<name>)`, and NOT wrapped in a silent
 * `if [ -n "${<name>}" ]` skip.
 *
 * @param {string} name
 * @param {string} workflowSource
 * @returns {boolean}
 */
export function isFailClosedProvisioned(name, workflowSource) {
  const guardAt = workflowSource.indexOf("require-deploy-secrets.mjs");
  if (guardAt === -1) return false;
  const stepStart = workflowSource.lastIndexOf("- name:", guardAt);
  if (stepStart === -1) return false;
  const lineEnd = workflowSource.indexOf("\n", guardAt);
  const invocation = workflowSource.slice(guardAt, lineEnd === -1 ? undefined : lineEnd);
  const stepHeader = workflowSource.slice(stepStart, guardAt);

  const inGuardEnv = stepHeader.includes(`${name}: \${{ secrets.${name} }}`);
  const inGuardArgs = new RegExp(`\\b${name}\\b`).test(invocation);
  const hasUpsert = workflowSource.includes(`"key":"${name}","value":strenv(${name})`);
  const hasSilentSkip = workflowSource.includes(`if [ -n "\${${name}}" ]`);

  return inGuardEnv && inGuardArgs && hasUpsert && !hasSilentSkip;
}

/**
 * True when `name` is provisioned in both deploy paths:
 *   - workflowSource: passed through from `secrets.<name>` and upserted into
 *     the app spec via `strenv(<name>)` (never shell-interpolated into yq),
 *     either fail-closed via `require-deploy-secrets.mjs` (preferred) or
 *     guarded on non-empty
 *   - pulumiSource: declared as a `secretEnv("<name>", ...)` call
 *
 * @param {string} name
 * @param {string} workflowSource
 * @param {string} pulumiSource
 * @returns {boolean}
 */
export function isSecretProvisioned(name, workflowSource, pulumiSource) {
  const hasPulumiSecretEnv = new RegExp(`secretEnv\\("${name}"`).test(pulumiSource);
  const perService = isPerServiceMapped(name, workflowSource);
  if (perService !== null) {
    return perService && hasPulumiSecretEnv;
  }
  const hasPassthrough = workflowSource.includes(`${name}: \${{ secrets.${name} }}`);
  const hasGuard = workflowSource.includes(`if [ -n "\${${name}}" ]`);
  const hasUpsert = workflowSource.includes(`"key":"${name}","value":strenv(${name})`);

  return (
    (isFailClosedProvisioned(name, workflowSource) || (hasPassthrough && hasGuard && hasUpsert)) &&
    hasPulumiSecretEnv
  );
}

/**
 * @param {{ names: string[], workflowSource: string, pulumiSource: string }} args
 * @returns {string[]} names that are NOT fully provisioned in both deploy paths
 */
export function findUnprovisionedSecrets({ names, workflowSource, pulumiSource }) {
  return names.filter((name) => !isSecretProvisioned(name, workflowSource, pulumiSource));
}

/* c8 ignore start -- CLI entrypoint, exercised via repo-audit not unit tests */
const isMain = process.argv[1] && process.argv[1].endsWith("check-deploy-secret-provisioning.mjs");

if (isMain) {
  const workflowSource = readFileSync(
    join(DEFAULT_ROOT, ".github/workflows/deploy-services.yml"),
    "utf8"
  );
  const pulumiSource = readFileSync(join(DEFAULT_ROOT, "infrastructure/pulumi/index.ts"), "utf8");

  const names = [
    ...new Set([
      ...SERVICE_SRC_DIRS.flatMap((dir) => findRequiredProductionSecrets(join(DEFAULT_ROOT, dir))),
      ...SERVICE_BOOTSTRAP_REQUIRED_SECRETS,
    ]),
  ];
  const findings = findUnprovisionedSecrets({ names, workflowSource, pulumiSource });

  process.exit(
    runCheck({
      name: "deploy-secret provisioning",
      findings,
      formatFinding: (name) =>
        `${name} — required in production but not provisioned in both deploy-services.yml and infrastructure/pulumi/index.ts`,
      passMessage: `PASS: all ${names.length} required-in-production secret(s) provisioned in both deploy paths`,
      failMessage:
        "FAIL: a secret required in production is not provisioned in both deploy paths.\n" +
        "Wire it into both .github/workflows/deploy-services.yml (doctl upsert) and\n" +
        "infrastructure/pulumi/index.ts (secretEnv call) — see #4064.",
    })
  );
}
/* c8 ignore stop */
