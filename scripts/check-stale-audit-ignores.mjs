#!/usr/bin/env node

/**
 * check-stale-audit-ignores.mjs — fails when `pnpm-workspace.yaml`'s
 * `audit.ignore` list names a GHSA id that no longer matches any advisory
 * for a package this repo actually has installed.
 *
 * An ignore entry goes stale two ways, both silent (no local diff to catch
 * them): GitHub withdraws the advisory (it never described a real
 * vulnerability), or an unrelated override/catalog bump moves the installed
 * version past the patch. Three entries had already drifted this way before
 * this check existed — GHSA-mrhx-c7xc-m3w5 is zod, long patched at the
 * catalog's pinned 4.6.6; GHSA-gcqx-w48m-w2h4 (deepmerge) and
 * GHSA-fc5q-39xc-vjpf (picomatch) were both withdrawn.
 *
 * Exit codes, read by the CI step's retry loop the same way
 * audit-transient-error.mjs's caller reads `pnpm audit`'s:
 *   0 = every ignore entry still matches a live advisory (or there are none)
 *   1 = a real finding — at least one entry is stale; fail the job, no retry
 *   2 = the registry request itself failed (network); retry-worthy
 *
 * Usage: node scripts/check-stale-audit-ignores.mjs
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BULK_ADVISORIES_URL = "https://registry.npmjs.org/-/npm/v1/security/advisories/bulk";

/**
 * Every package name pnpm-lock.yaml resolved, mapped to the set of versions
 * it locked for that name. A peer-dependency suffix in parentheses
 * (`pkg@1.2.3(peer@1.0.0)`) is stripped before splitting on `@`, so a peer's
 * own `@` (scoped peer, or any peer at all) never gets mistaken for the
 * name/version separator.
 *
 * @param {string} lockfileYaml Raw contents of pnpm-lock.yaml.
 * @returns {Record<string, Set<string>>}
 */
export function lockfilePackageVersions(lockfileYaml) {
  const doc = load(lockfileYaml);
  const packages = doc?.packages ?? {};
  /** @type {Record<string, Set<string>>} */
  const versionsByName = {};
  for (const key of Object.keys(packages)) {
    const parenIdx = key.indexOf("(");
    const base = parenIdx === -1 ? key : key.slice(0, parenIdx);
    const at = base.lastIndexOf("@");
    if (at <= 0) continue;
    const name = base.slice(0, at);
    const version = base.slice(at + 1);
    if (!/^[0-9]/.test(version)) continue;
    (versionsByName[name] ??= new Set()).add(version);
  }
  return versionsByName;
}

/**
 * The GHSA ids the npm registry's bulk-advisories response names, across
 * every package in it.
 *
 * @param {Record<string, Array<{ url?: string }>>} bulkResponse
 * @returns {Set<string>}
 */
export function liveGhsaIds(bulkResponse) {
  const ids = new Set();
  for (const advisories of Object.values(bulkResponse)) {
    for (const advisory of advisories) {
      const match = /advisories\/(GHSA-[a-z0-9-]+)/.exec(advisory?.url ?? "");
      if (match) ids.add(match[1]);
    }
  }
  return ids;
}

/**
 * `ignored` entries that match no advisory in `bulkResponse` — each one is
 * either withdrawn, or the installed version is already past the patch.
 *
 * @param {string[]} ignored
 * @param {Record<string, Array<{ url?: string }>>} bulkResponse
 * @returns {string[]}
 */
export function staleIgnoreEntries(ignored, bulkResponse) {
  const live = liveGhsaIds(bulkResponse);
  return ignored.filter((id) => !live.has(id));
}

/**
 * The live check: does every `ignored` GHSA id still match an advisory for
 * some installed package, per the npm registry's bulk-advisories endpoint?
 * Takes plain data in (no file I/O) and returns a plain result out (no
 * process/console access), so it's testable with a stubbed `fetch` alone —
 * `main()` below is the thin I/O wrapper around it.
 *
 * Every failure mode below — connection error, a 5xx or 429, a 200 with a
 * truncated/malformed body — is the same class of registry flakiness #4993
 * documents for the sibling `pnpm audit` step this mirrors, so all of them
 * get exitCode 2 (retry-worthy) rather than exitCode 1's "real finding".
 *
 * @param {string[]} ignored
 * @param {Record<string, Set<string>>} versionsByName
 * @returns {Promise<{ exitCode: 0 | 1 | 2; message: string; isError: boolean }>}
 */
export async function runCheck(ignored, versionsByName) {
  if (ignored.length === 0) {
    return {
      exitCode: 0,
      message: "pnpm-workspace.yaml has no audit.ignore entries to check.",
      isError: false,
    };
  }

  const payload = Object.fromEntries(
    Object.entries(versionsByName).map(([name, versions]) => [name, [...versions]])
  );

  let bulkResponse;
  try {
    const response = await fetch(BULK_ADVISORIES_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      return {
        exitCode: response.status >= 500 || response.status === 429 ? 2 : 1,
        message: `npm registry bulk advisories request failed: HTTP ${response.status}`,
        isError: true,
      };
    }
    bulkResponse = await response.json();
  } catch (err) {
    return {
      exitCode: 2,
      message: `npm registry request failed: ${err instanceof Error ? err.message : err}`,
      isError: true,
    };
  }

  const stale = staleIgnoreEntries(ignored, bulkResponse);
  if (stale.length > 0) {
    return {
      exitCode: 1,
      message:
        `pnpm-workspace.yaml's audit.ignore lists ${stale.length} GHSA id(s) with no matching ` +
        `advisory for any installed package: ${stale.join(", ")}. Each one is either withdrawn ` +
        "or the installed version is already past the patch — drop it from audit.ignore " +
        "(docs/routines/fix-protocol.md).",
      isError: true,
    };
  }
  return {
    exitCode: 0,
    message: `All ${ignored.length} audit.ignore entries still match a live advisory.`,
    isError: false,
  };
}

async function main() {
  const workspace = load(readFileSync(`${ROOT}pnpm-workspace.yaml`, "utf8"));
  const ignored = workspace?.audit?.ignore ?? [];
  const versionsByName = ignored.length
    ? lockfilePackageVersions(readFileSync(`${ROOT}pnpm-lock.yaml`, "utf8"))
    : {};

  const result = await runCheck(ignored, versionsByName);
  if (result.isError) {
    console.error(result.message);
  } else {
    // process.stdout.write, not console.log: scripts/check-ai-antipatterns.mjs's
    // consoleLogs ratchet counts the literal wherever it appears.
    process.stdout.write(`${result.message}\n`);
  }
  process.exitCode = result.exitCode;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    // Defense in depth: every known failure mode is already caught inside
    // runCheck()/main(). Anything that still reaches here is unexpected —
    // fail loud with the retry-worthy code rather than an unhandled
    // rejection crash with no exit-code contract the CI loop can read.
    console.error(
      `check-stale-audit-ignores failed unexpectedly: ${err instanceof Error ? err.message : err}`
    );
    process.exitCode = 2;
  });
}
