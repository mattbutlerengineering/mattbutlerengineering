#!/usr/bin/env node

/**
 * Architecture fitness test: no app may reference a CSS custom property that
 * neither the rialto token sheet nor that app's own CSS defines. A phantom
 * `var(--…)` silently renders its literal fallback, so the declaration
 * ignores the design system and dark mode and no visual test catches it.
 *
 * The resolver lives in `scripts/lib/css-tokens.mjs` and is shared with
 * `scripts/__tests__/phantom-tokens.test.mjs`, which keeps its unit tests.
 * This entry point exists so the gate also runs in `pnpm repo-audit` — and
 * therefore in `/local-ci-precheck`'s audit lane — instead of only in CI's
 * `Test (Node 22, rest)` job, where it cost a full round-trip per breakage
 * (runs 49842586746, 49645405733 and 49642937081 in the week to 2026-12-16).
 *
 * Usage: node scripts/check-phantom-tokens.mjs [--root <dir>]
 * Exit code: 0 when every reference resolves, 1 otherwise.
 */

import { readdirSync } from "node:fs";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";
import {
  cssFilesIn,
  collectDefinedFromFiles,
  collectReferencesFromFiles,
  findUnresolvedReferences,
} from "./lib/css-tokens.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The canonical rialto token layer, imported by every app via `…/rialto/styles`. */
const RIALTO_TOKEN_DIRS = ["packages/rialto/src/tokens", "packages/rialto/src/styles"];

/** Apps that ship CSS under `src/`, newest-first discovery so a new app is guarded too. */
function appsWithCss(root) {
  const appsDir = join(root, "apps");
  return readdirSync(appsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => cssFilesIn(join(appsDir, name, "src")).length > 0)
    .sort();
}

/**
 * Pure scan: every unresolved custom property, per app.
 *
 * @param {string} [root] repo root to scan; defaults to this repo
 * @returns {{ app: string, token: string, files: string[] }[]} sorted by app then token
 */
export function findPhantomTokens(root = DEFAULT_ROOT) {
  const rialtoDefined = collectDefinedFromFiles(
    RIALTO_TOKEN_DIRS.flatMap((dir) => cssFilesIn(join(root, dir)))
  );

  return appsWithCss(root).flatMap((app) => {
    const files = cssFilesIn(join(root, "apps", app, "src"));
    const references = collectReferencesFromFiles(files);
    const defined = new Set([...rialtoDefined, ...collectDefinedFromFiles(files)]);
    return findUnresolvedReferences(references.keys(), defined).map((token) => ({
      app,
      token,
      files: references
        .get(token)
        .map((file) => relative(root, file).split(sep).join("/"))
        .sort(),
    }));
  });
}

function rootFromArgs(argv) {
  const index = argv.indexOf("--root");
  return index === -1 ? DEFAULT_ROOT : argv[index + 1];
}

if (process.argv[1] && process.argv[1].endsWith("check-phantom-tokens.mjs")) {
  const root = rootFromArgs(process.argv);
  const apps = appsWithCss(root);

  process.exit(
    apps.length === 0
      ? runCheck({
          name: "phantom CSS tokens",
          findings: [
            { text: "found no app CSS to scan — a scan that matches nothing is not a pass" },
          ],
          formatFinding: (f) => f.text,
        })
      : runCheck({
          name: "phantom CSS tokens",
          findings: findPhantomTokens(root).map((finding) => ({
            text: `${finding.app}: ${finding.token} referenced in ${finding.files.join(", ")}`,
          })),
          formatFinding: (f) => f.text,
          passMessage: `PASS: every var(--…) in ${apps.join(", ")} resolves to a rialto or app-local token.`,
          failMessage:
            "FAIL: phantom CSS custom properties. Each renders its literal fallback, ignoring the\n" +
            "design system and dark mode. Define the token, or correct the reference to one that exists:",
        })
  );
}
