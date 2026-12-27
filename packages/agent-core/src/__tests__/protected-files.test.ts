import { describe, it, expect } from "vitest";
import { findProtectedViolations, ProtectedFilesError } from "../protected-files.js";

/** Violations for a change set whose history and final diff are both `files`. */
function check(files: readonly string[], existingAtBase: readonly string[] = []) {
  return findProtectedViolations({
    touched: files,
    net: files,
    existingAtBase: new Set(existingAtBase),
  });
}

const MIGRATION = "services/users/prisma/migrations/20260101000000_init/migration.sql";

describe("findProtectedViolations", () => {
  describe("existing-migration", () => {
    it("blocks a change to a migration that exists at the base", () => {
      expect(check([MIGRATION], [MIGRATION])).toEqual([
        { file: MIGRATION, rule: "existing-migration" },
      ]);
    });

    it("blocks a change to an existing SQL migration outside prisma/", () => {
      const file = "db/migrations/0001_init.sql";
      expect(check([file], [file])).toEqual([{ file, rule: "existing-migration" }]);
    });

    it("allows a new migration", () => {
      expect(check([MIGRATION])).toEqual([]);
    });

    it("allows an existing source file in a directory named migrations", () => {
      const file = "packages/cli/src/migrations/run.ts";
      expect(check([file], [file])).toEqual([]);
    });
  });

  describe("pulumi-prod-config", () => {
    it("blocks Pulumi.prod.yaml", () => {
      const file = "infrastructure/pulumi/Pulumi.prod.yaml";
      expect(check([file], [file])).toEqual([{ file, rule: "pulumi-prod-config" }]);
    });

    it("allows Pulumi.yaml", () => {
      expect(check(["infrastructure/pulumi/Pulumi.yaml"])).toEqual([]);
    });
  });

  describe("env-file", () => {
    it.each([
      ".env",
      "services/agent/.env.local",
      "prod.env",
      ".ENV",
      ".env.example.local",
      ".env.examples",
    ])("blocks %s", (file) => {
      expect(check([file])).toEqual([{ file, rule: "env-file" }]);
    });

    it.each([
      "apps/gen/.env.example",
      ".env.sample",
      "services/agent/.env.template",
      "prod.env.example",
      "src/env.ts",
      ".envrc",
      "docs/environment.md",
    ])("allows %s", (file) => {
      expect(check([file])).toEqual([]);
    });
  });

  describe("claude-config", () => {
    it.each([".claude/settings.json", "packages/rialto/.claude/rules/a.md"])(
      "blocks %s",
      (file) => {
        expect(check([file])).toEqual([{ file, rule: "claude-config" }]);
      }
    );

    it.each(["CLAUDE.md", "docs/claude/notes.md", ".claude-plugin/plugin.json"])(
      "allows %s",
      (file) => {
        expect(check([file])).toEqual([]);
      }
    );
  });

  describe("lockfile-without-manifest", () => {
    it("blocks pnpm-lock.yaml with no package.json change", () => {
      expect(check(["pnpm-lock.yaml", "src/a.ts"])).toEqual([
        { file: "pnpm-lock.yaml", rule: "lockfile-without-manifest" },
      ]);
    });

    it("allows pnpm-lock.yaml alongside a package.json change", () => {
      expect(check(["pnpm-lock.yaml", "packages/a/package.json"])).toEqual([]);
    });

    it("blocks when the package.json change was reverted before the final diff", () => {
      expect(
        findProtectedViolations({
          touched: ["pnpm-lock.yaml", "package.json"],
          net: ["pnpm-lock.yaml"],
          existingAtBase: new Set(),
        })
      ).toEqual([{ file: "pnpm-lock.yaml", rule: "lockfile-without-manifest" }]);
    });
  });

  it("blocks a protected file that history carries but the final diff does not", () => {
    expect(
      findProtectedViolations({ touched: [".env"], net: [], existingAtBase: new Set() })
    ).toEqual([{ file: ".env", rule: "env-file" }]);
  });
});

describe("ProtectedFilesError", () => {
  it("names every file and its rule", () => {
    const error = new ProtectedFilesError([
      { file: ".env", rule: "env-file" },
      { file: ".claude/settings.json", rule: "claude-config" },
    ]);

    expect(error.message).toContain(".env (rule: env-file)");
    expect(error.message).toContain(".claude/settings.json (rule: claude-config)");
  });
});
