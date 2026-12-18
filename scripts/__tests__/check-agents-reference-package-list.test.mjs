import { describe, it, expect } from "vitest";
import { findUndocumentedPackages } from "../check-agents-reference-package-list.mjs";

/**
 * `packages/hospitality-sidenav` and `packages/site-nav` were added without
 * a mention in docs/agents-reference.md's "Packages" bullet, which (unlike
 * root CLAUDE.md) has no generic packages/* catch-all — the drift this
 * check catches.
 */
describe("findUndocumentedPackages", () => {
  const packagesBullet = "- `packages/` — Shared libraries: `agent-core`, `types`.";

  it("flags a package dir the bullet doesn't name", () => {
    const findings = findUndocumentedPackages({
      packageDirs: ["agent-core", "site-nav"],
      packagesBullet,
    });
    expect(findings).toEqual(["site-nav"]);
  });

  it("does not flag a package dir the bullet already names", () => {
    const findings = findUndocumentedPackages({
      packageDirs: ["agent-core", "types"],
      packagesBullet,
    });
    expect(findings).toEqual([]);
  });

  it("does not partial-match one package name against another", () => {
    const findings = findUndocumentedPackages({
      packageDirs: ["agent-core-extra"],
      packagesBullet,
    });
    expect(findings).toEqual(["agent-core-extra"]);
  });
});
