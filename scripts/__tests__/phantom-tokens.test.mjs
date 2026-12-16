import { describe, test, expect } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  collectDefinedProperties,
  collectReferencedProperties,
  findUnresolvedReferences,
  collectDefinedFromFiles,
  cssFilesIn,
} from "../lib/css-tokens.mjs";
import { findPhantomTokens } from "../check-phantom-tokens.mjs";

/**
 * Monorepo-wide phantom-token guard. Every custom property an app references
 * via `var(--…)` must resolve to a definition in the rialto token sheet or in
 * that same app. A reference to an undefined token (e.g. `--color-primary` or
 * the misspelled `--rialto-space-6`) silently renders its literal fallback —
 * ignoring the design system and dark mode — and no visual test catches it.
 * Deliberate app-local aliases (e.g. hospitality's `--color-background` mapped
 * onto a rialto token) are fine: the guard checks *resolution*, not naming.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** The canonical rialto token layer (imported by every app via `@…/rialto/styles`). */
const RIALTO_TOKEN_DIRS = [
  path.join(REPO_ROOT, "packages/rialto/src/tokens"),
  path.join(REPO_ROOT, "packages/rialto/src/styles"),
];

describe("css-tokens resolver", () => {
  test("collectDefinedProperties captures declarations, not var() references", () => {
    const defined = collectDefinedProperties(":root { --a: 1px; } .x { color: var(--b); }");
    expect([...defined]).toEqual(["--a"]);
  });

  test("collectReferencedProperties captures var() names with and without a fallback", () => {
    const referenced = collectReferencedProperties(".x { color: var(--a); gap: var( --b , 4px); }");
    expect([...referenced].sort()).toEqual(["--a", "--b"]);
  });

  test("comments never count as definitions or references", () => {
    expect(collectDefinedProperties("/* --a: 1; */").size).toBe(0);
    expect(collectReferencedProperties("/* var(--a) */").size).toBe(0);
  });

  test("findUnresolvedReferences flags a referenced token that nothing defines", () => {
    const referenced = collectReferencedProperties(".x { color: var(--nonexistent-xyz); }");
    const defined = collectDefinedProperties(":root { --rialto-accent: gold; }");
    expect(findUnresolvedReferences(referenced, defined)).toEqual(["--nonexistent-xyz"]);
  });

  test("findUnresolvedReferences resolves a deliberate app-local alias", () => {
    const referenced = collectReferencedProperties(".x { background: var(--color-background); }");
    const rialto = collectDefinedProperties(":root { --rialto-surface: #fff; }");
    const appLocal = collectDefinedProperties(
      ":root { --color-background: var(--rialto-surface); }"
    );
    const defined = new Set([...rialto, ...appLocal]);
    expect(findUnresolvedReferences(referenced, defined)).toEqual([]);
  });
});

const rialtoDefined = collectDefinedFromFiles(RIALTO_TOKEN_DIRS.flatMap((dir) => cssFilesIn(dir)));

describe("monorepo CSS custom-property resolution", () => {
  test("the rialto token sheet defines a non-trivial set of tokens", () => {
    expect(rialtoDefined.size).toBeGreaterThan(50);
  });

  // The repo-wide assertion lives in `scripts/check-phantom-tokens.mjs` so
  // `pnpm repo-audit` (and `/local-ci-precheck`'s audit lane) gate on it too,
  // instead of this vitest suite alone; `check-phantom-tokens.test.mjs` pins
  // its findings. Kept here so the CI `test` leg still fails on a phantom
  // token even if the audit leg is skipped.
  test("no app references a custom property that nothing defines", () => {
    expect(findPhantomTokens()).toEqual([]);
  });
});
