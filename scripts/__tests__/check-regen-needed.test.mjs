import { describe, it, expect } from "vitest";
import { needsFullRegen } from "../check-regen-needed.mjs";

describe("needsFullRegen", () => {
  it("returns false for empty diff", () => {
    expect(needsFullRegen([])).toBe(false);
  });

  it("returns false for test-only diff (*.test.ts)", () => {
    expect(
      needsFullRegen([
        "packages/auth/src/__tests__/auth.test.ts",
        "services/users/src/routes/users.test.ts",
      ])
    ).toBe(false);
  });

  it("returns false for *.spec.ts files", () => {
    expect(needsFullRegen(["apps/hospitality/src/spec/booking.spec.ts"])).toBe(false);
  });

  it("returns false for *.test.mjs files", () => {
    expect(needsFullRegen(["scripts/__tests__/collect-agent-cost.test.mjs"])).toBe(false);
  });

  it("returns false for files in dist/", () => {
    expect(needsFullRegen(["packages/rialto/dist/index.js"])).toBe(false);
  });

  it("returns false for files in generated/", () => {
    expect(needsFullRegen(["services/users/src/generated/prisma/index.d.ts"])).toBe(false);
  });

  it("returns false for unrelated non-test source files in packages/apps/services/tools/infrastructure", () => {
    expect(needsFullRegen(["packages/auth/src/index.ts"])).toBe(false);
    expect(needsFullRegen(["apps/hospitality/src/components/BookingWidget.tsx"])).toBe(false);
    expect(needsFullRegen(["infrastructure/pulumi/index.ts"])).toBe(false);
    expect(needsFullRegen(["services/users/src/routes/users.ts"])).toBe(false);
    expect(needsFullRegen(["tools/cli/src/commands/agent.ts"])).toBe(false);
    expect(needsFullRegen(["packages/types/src/schemas/venue.ts"])).toBe(false);
  });

  it("returns true when rialto or rialto-catalog source files change", () => {
    expect(needsFullRegen(["packages/rialto/src/components/Button/Button.ts"])).toBe(true);
    expect(needsFullRegen(["packages/rialto-catalog/src/catalog.ts"])).toBe(true);
  });

  it("returns true when router files, shipped-features, or generator scripts change", () => {
    expect(needsFullRegen(["apps/marketing/src/App.tsx"])).toBe(true);
    expect(needsFullRegen(["apps/marketing/src/data/shipped-features.json"])).toBe(true);
    expect(needsFullRegen(["scripts/generate-sitemap.mjs"])).toBe(true);
    expect(needsFullRegen(["tools/cli/src/commands/sync-rules.ts"])).toBe(true);
  });

  it("returns true when pnpm-workspace.yaml changes (dep-graph trigger)", () => {
    expect(needsFullRegen(["pnpm-workspace.yaml"])).toBe(true);
  });

  it("returns true when mix of test and regen-source files", () => {
    expect(
      needsFullRegen([
        "packages/auth/src/__tests__/auth.test.ts",
        "packages/rialto/src/components/Button/Button.tsx",
      ])
    ).toBe(true);
  });

  it("returns false for docs/ changes outside workspace packages", () => {
    expect(needsFullRegen(["docs/architecture/adr-001.md"])).toBe(false);
  });

  it("returns false for .github/ workflow changes", () => {
    expect(needsFullRegen([".github/workflows/ci.yml"])).toBe(false);
  });

  it("returns false for root markdown changes other than AGENTS.md", () => {
    expect(needsFullRegen(["README.md", "CLAUDE.md"])).toBe(false);
  });

  it("returns true when only AGENTS.md changed (.cursorrules is generated from it)", () => {
    expect(needsFullRegen(["AGENTS.md"])).toBe(true);
  });

  it("returns true for package.json changes in a workspace package (dep-graph trigger)", () => {
    expect(needsFullRegen(["packages/auth/package.json"])).toBe(true);
  });
});

describe("collectChangedFiles (#7263)", () => {
  it("unions committed, staged, unstaged and untracked files", async () => {
    const { collectChangedFiles, CHANGE_SET_GIT_ARGS } = await import("../check-regen-needed.mjs");
    const byQuery = new Map([
      ["diff --name-only --no-renames origin/main...HEAD", "a.ts\nshared.ts\n"],
      ["diff --name-only --no-renames --cached", "b.ts\n"],
      ["diff --name-only --no-renames", "c.ts\nshared.ts\n"],
      ["ls-files --others --exclude-standard", "d.ts\n"],
    ]);
    const files = collectChangedFiles((args) => byQuery.get(args.join(" ")) ?? "");
    expect(files.sort()).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "shared.ts"]);
    expect(CHANGE_SET_GIT_ARGS).toHaveLength(4);
  });

  it("an uncommitted regen-source edit reaches the decision — the #7263 shape", async () => {
    const { collectChangedFiles } = await import("../check-regen-needed.mjs");
    const { needsFullRegen } = await import("../check-regen-needed.mjs");
    // Committed range empty (worker has not committed yet); the edit is unstaged.
    const files = collectChangedFiles((args) =>
      args.join(" ") === "diff --name-only --no-renames"
        ? "packages/rialto/src/components/Button/Button.tsx\n"
        : ""
    );
    expect(needsFullRegen(files)).toBe(true);
  });

  it("propagates a git failure so the entry point fails closed to full", async () => {
    const { collectChangedFiles } = await import("../check-regen-needed.mjs");
    expect(() =>
      collectChangedFiles(() => {
        throw new Error("git exploded");
      })
    ).toThrow("git exploded");
  });
});

describe("rename visibility (#7313 review)", () => {
  it("queries carry --no-renames so a rename out of a source path surfaces its deletion", async () => {
    const { CHANGE_SET_GIT_ARGS } = await import("../check-regen-needed.mjs");
    for (const args of CHANGE_SET_GIT_ARGS.filter((a) => a[0] === "diff")) {
      expect(args).toContain("--no-renames");
    }
  });

  it("a rename reported as delete(old)+add(new) reaches the decision via the old path", async () => {
    const { collectChangedFiles, needsFullRegen } = await import("../check-regen-needed.mjs");
    // With --no-renames, the committed range lists both sides of the rename.
    const files = collectChangedFiles((args) =>
      args.includes("origin/main...HEAD")
        ? "packages/rialto/src/components/OldButton.tsx\ndocs/old-moved.md\n"
        : ""
    );
    expect(needsFullRegen(files)).toBe(true);
  });
});

describe("affectedFamilyIds", () => {
  it("returns only the exact family ids whose inputs changed", async () => {
    const { affectedFamilyIds } = await import("../check-regen-needed.mjs");
    expect(affectedFamilyIds(["services/reservations/src/services/hold.ts"])).toEqual([]);
    expect(affectedFamilyIds(["AGENTS.md"])).toEqual(["cursorrules"]);
    expect(affectedFamilyIds(["packages/auth/package.json"])).toEqual([
      "dep-graph-md",
      "dep-graph-json",
    ]);
    expect(affectedFamilyIds(["packages/rialto/src/components/Button/Button.tsx"])).toEqual([
      "rialto-registry",
      "rialto-catalog-schemas",
    ]);
  });
});
