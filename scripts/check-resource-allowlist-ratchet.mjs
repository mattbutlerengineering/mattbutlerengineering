#!/usr/bin/env node

/**
 * Architecture fitness test: `infrastructure/resource-allowlist.json` (resources
 * deliberately not managed by IaC) can only shrink. Decision and rejected
 * alternatives: docs/adr/ADR-063-dockerfile-hygiene-is-a-ratcheted-repo-audit-check.md.
 *
 * Each section (`workers`, `digitalocean_apps`, `dns_records`, ...) is pinned by
 * `infrastructure/resource-allowlist-count.json`. Rules:
 *   - count-exceeded: a section has more entries than the count file allows,
 *     so adding an entry shows up as a count change in the diff for the Owner.
 *   - count-stale: the count file is higher than reality; lower it.
 *   - missing-reason: an entry has no non-empty `reason`.
 *
 * `scripts/resource-audit.mjs` (the live-cloud comparison) is untouched.
 *
 * Usage: node scripts/check-resource-allowlist-ratchet.mjs [--root <dir>]
 * Exit code: 0 when the allowlist matches its pinned counts, 1 otherwise
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST_PATH = "infrastructure/resource-allowlist.json";
const COUNT_PATH = "infrastructure/resource-allowlist-count.json";

/** Sections of the allowlist: every array-valued key (`$schema`, `description` are strings). */
function sectionsOf(allowlist) {
  return Object.entries(allowlist).filter(([, value]) => Array.isArray(value));
}

/** Pure check — returns findings, never logs or exits. */
export function checkResourceAllowlistRatchet(allowlist, counts) {
  const sections = new Map(sectionsOf(allowlist));
  const names = new Set([...sections.keys(), ...Object.keys(counts)]);
  const findings = [];

  for (const section of names) {
    const entries = sections.get(section) ?? [];
    const pinned = counts[section] ?? 0;
    if (entries.length > pinned) {
      findings.push({
        rule: "count-exceeded",
        section,
        message: `${section} has ${entries.length} entries, count file allows ${pinned} (the allowlist only shrinks)`,
      });
    } else if (entries.length < pinned) {
      findings.push({
        rule: "count-stale",
        section,
        message: `${section} has ${entries.length} entries but the count file says ${pinned}; lower it`,
      });
    }
    entries.forEach((entry, index) => {
      if (typeof entry?.reason !== "string" || entry.reason.trim() === "") {
        findings.push({
          rule: "missing-reason",
          section,
          message: `${section}[${index}] (${entry?.name ?? "unnamed"}) has no non-empty reason`,
        });
      }
    });
  }
  return findings;
}

function rootFromArgs(argv) {
  const index = argv.indexOf("--root");
  return index === -1 ? DEFAULT_ROOT : argv[index + 1];
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-resource-allowlist-ratchet.mjs");

if (isMain) {
  const root = rootFromArgs(process.argv);
  const allowlist = JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), "utf-8"));
  const counts = JSON.parse(readFileSync(join(root, COUNT_PATH), "utf-8"));

  process.exit(
    runCheck({
      name: "Resource allowlist ratchet",
      findings: checkResourceAllowlistRatchet(allowlist, counts),
      formatFinding: (f) => `${ALLOWLIST_PATH}: [${f.rule}] ${f.message}`,
      passMessage:
        "PASS: Resource allowlist matches its pinned counts and every entry has a reason.",
      failMessage:
        "FAIL: Resource allowlist ratchet found issues.\n" +
        `Entries only shrink. Raising a count in ${COUNT_PATH} needs the Owner's review;\n` +
        "a count above reality means an entry was removed: lower it.",
    })
  );
}
