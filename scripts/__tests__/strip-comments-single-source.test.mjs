/**
 * Guards the fix for #12337-class comment-stripping bugs (RED/GREEN demonstrated in
 * check-audit-persistence-caller.test.mjs and check-workflow-pr-scope.test.mjs): a
 * hand-rolled, quote-unaware comment stripper corrupts matching whenever a `//`, `#` or
 * block-comment marker sits inside a string literal on the same line as the real text
 * being matched. `scripts/lib/strip-comments.mjs` is the one quote-aware implementation;
 * this test fails the moment a *new* direct child of `scripts/` reimplements block-comment
 * stripping (the `/\*[\s\S]*?\*\//` idiom) instead of importing it.
 *
 * Scoped to `scripts/*.mjs` only — the top-level fitness-check scripts this bug actually
 * hit. `scripts/lib/**` and `scripts/__tests__/**` are a different tier (shared helpers,
 * test fixtures) not covered by this guard.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The literal regex source of the hand-rolled block-comment-strip idiom, as it appears
 * written out in a script's own source text (not as a RegExp — a plain substring check). */
const BLOCK_COMMENT_STRIP_SOURCE = String.raw`/\*[\s\S]*?\*\/`;

const hasBlockCommentStrip = (text) => text.includes(BLOCK_COMMENT_STRIP_SOURCE);

/**
 * Existing, audited uses of the same regex idiom for a narrower, non-vulnerable purpose
 * (matching a bounded snippet, not stripping comments from general source to reveal real
 * code underneath — see each entry's reason).
 */
const BASELINE = {
  "check-ai-antipatterns.mjs":
    "CATCH_BODY_CORE matches a catch block's own body for emptiness; it has no string " +
    "literals to misread and nothing is revealed underneath, so the quote-interaction " +
    "defect does not apply (#12337).",
};

describe("stripComments has a single source", () => {
  it("no other scripts/*.mjs file reimplements block-comment stripping", () => {
    const offenders = readdirSync(SCRIPTS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".mjs"))
      .map((entry) => entry.name)
      .filter((name) => !(name in BASELINE))
      .filter((name) => hasBlockCommentStrip(readFileSync(join(SCRIPTS_DIR, name), "utf-8")));

    expect(offenders).toEqual([]);
  });

  it("the baseline only names files that still exist and still match", () => {
    const stale = Object.keys(BASELINE).filter((name) => {
      try {
        return !hasBlockCommentStrip(readFileSync(join(SCRIPTS_DIR, name), "utf-8"));
      } catch {
        return true;
      }
    });
    expect(stale).toEqual([]);
  });
});
