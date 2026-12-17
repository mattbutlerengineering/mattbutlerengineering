import { describe, test, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findPhantomTokens } from "../check-phantom-tokens.mjs";

/**
 * Pins the repo-audit phantom-token gate against the real breakages it was
 * added for: `--rialto-space-3` on the site-live reveal (CI run 49842586746,
 * branch `feat/issue-12540-site-live-reveal`), `--presence-colour` on the
 * floor-plan presence overlay (run 49645405733) and the `--pn-*` set on the
 * paper-night hero (run 49642937081). Each referenced a custom property that
 * nothing defines, so the declaration silently rendered its literal fallback
 * and ignored both the design system and dark mode.
 */

/** Builds a throwaway tree shaped like the repo: rialto tokens + one app. */
function fixture(appCss) {
  const root = mkdtempSync(join(tmpdir(), "phantom-tokens-"));
  mkdirSync(join(root, "packages/rialto/src/tokens"), { recursive: true });
  mkdirSync(join(root, "packages/rialto/src/styles"), { recursive: true });
  mkdirSync(join(root, "apps/hospitality/src/components"), { recursive: true });
  writeFileSync(
    join(root, "packages/rialto/src/tokens/tokens.css"),
    ":root { --rialto-space-2: 8px; --rialto-space-4: 16px; }"
  );
  writeFileSync(join(root, "apps/hospitality/src/components/thing.module.css"), appCss);
  return root;
}

describe("findPhantomTokens", () => {
  let misspelled;
  let fixed;

  beforeAll(() => {
    misspelled = fixture(".reveal { gap: var(--rialto-space-3); }");
    fixed = fixture(".reveal { gap: var(--rialto-space-4); }");
  });

  afterAll(() => {
    for (const root of [misspelled, fixed]) rmSync(root, { recursive: true, force: true });
  });

  test("flags a rialto token the token sheet does not define", () => {
    const findings = findPhantomTokens(misspelled);
    expect(findings.map((f) => f.token)).toEqual(["--rialto-space-3"]);
    expect(findings[0].app).toBe("hospitality");
    expect(findings[0].files).toEqual(["apps/hospitality/src/components/thing.module.css"]);
  });

  test("passes once the reference names a token that resolves", () => {
    expect(findPhantomTokens(fixed)).toEqual([]);
  });

  test("resolves an app-local alias defined in the app's own CSS", () => {
    const root = fixture(
      ":root { --reveal-ink: var(--rialto-space-2); }\n.reveal { gap: var(--reveal-ink); }"
    );
    try {
      expect(findPhantomTokens(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("reports every file that references the same phantom token", () => {
    const root = fixture(".a { color: var(--presence-colour); }");
    writeFileSync(
      join(root, "apps/hospitality/src/components/other.module.css"),
      ".b { color: var(--presence-colour); }"
    );
    try {
      const findings = findPhantomTokens(root);
      expect(findings.map((f) => f.token)).toEqual(["--presence-colour"]);
      expect(findings[0].files).toEqual([
        "apps/hospitality/src/components/other.module.css",
        "apps/hospitality/src/components/thing.module.css",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails closed when no app CSS is in scope, rather than passing an empty scan", () => {
    const root = mkdtempSync(join(tmpdir(), "phantom-tokens-empty-"));
    mkdirSync(join(root, "apps/hospitality/src"), { recursive: true });
    mkdirSync(join(root, "packages/rialto/src/tokens"), { recursive: true });
    try {
      const findings = findPhantomTokens(root);
      expect(findings).toHaveLength(1);
      expect(findings[0].reason).toMatch(/a scan that matches nothing is not a pass/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the real repository has no phantom tokens", () => {
    expect(findPhantomTokens()).toEqual([]);
  });
});
