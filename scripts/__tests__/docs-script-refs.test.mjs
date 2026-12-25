/**
 * Pins two docs that once described operator scripts the repo has since
 * deleted (or, for infrastructure/docs/RUNBOOKS.md, never built): a doc that
 * names a `scripts/`-rooted file in backtick code must point at a file that
 * actually exists, relative to the directory the surrounding command `cd`s
 * into (or the doc's own package root when there is no `cd`).
 */

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * @param {string} docRelPath - doc path, relative to ROOT
 * @param {string} baseRelPath - directory `scripts/...` references resolve against, relative to ROOT
 */
function scriptRefsInDoc(docRelPath, baseRelPath) {
  const content = readFileSync(resolve(ROOT, docRelPath), "utf8");
  const refs = [];
  const re = /\b(?:src\/)?scripts\/[\w-]+\.(?:ts|js|mjs)\b/g;
  let m;
  while ((m = re.exec(content))) {
    refs.push({ ref: m[0], resolved: resolve(ROOT, baseRelPath, m[0]) });
  }
  return refs;
}

describe("docs script references stay live", () => {
  it("services/reservations/docs/reference/testing-and-ops.md names only scripts that exist", () => {
    const refs = scriptRefsInDoc(
      "services/reservations/docs/reference/testing-and-ops.md",
      "services/reservations"
    );
    for (const { ref, resolved } of refs) {
      expect(existsSync(resolved), `${ref} -> ${resolved}`).toBe(true);
    }
  });

  it("infrastructure/docs/RUNBOOKS.md names only scripts that exist", () => {
    const refs = scriptRefsInDoc("infrastructure/docs/RUNBOOKS.md", "infrastructure/pulumi");
    for (const { ref, resolved } of refs) {
      expect(existsSync(resolved), `${ref} -> ${resolved}`).toBe(true);
    }
  });
});
