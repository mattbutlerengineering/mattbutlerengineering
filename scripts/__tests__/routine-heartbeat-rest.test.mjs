import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The built-in GitHub MCP server is retired; the heartbeat the liveness
// sensor reads must be posted through `gh api` REST (#10818).
const ROUTINES = ["mbe-daily-issue", "mbe-auditor", "mbe-morning"];

describe("routine heartbeat uses gh api REST (#10818)", () => {
  for (const name of ROUTINES) {
    const text = readFileSync(resolve("docs/routines", `${name}.md`), "utf8");
    it(`${name} has no retired mcp__github__ tool`, () => {
      expect(text).not.toContain("mcp__github__");
    });
    it(`${name} posts the heartbeat via gh api on #6211`, () => {
      expect(text).toContain("issues/6211/comments");
    });
  }
});
