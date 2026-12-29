import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { HEARTBEAT_ISSUE_NUMBER } from "../routine-manifest.mjs";

// mbe-ui-quality's GitHub path is `gh api` REST; the built-in GitHub MCP
// server is retired (#10814).
const text = readFileSync(resolve("docs/routines/mbe-ui-quality.md"), "utf8");

describe("mbe-ui-quality prompt uses gh api REST (#10814)", () => {
  it("names no retired mcp__github__ tool", () => {
    expect(text).not.toContain("mcp__github__");
  });
  it("spells out the REST calls for issue read, create, update and search", () => {
    expect(text).toContain("issues/<N>");
    expect(text).toContain("-X POST repos/mattbutlerengineering/mattbutlerengineering/issues");
    expect(text).toContain("-X PATCH");
    expect(text).toContain("search/issues");
    expect(text).toContain(`issues/${HEARTBEAT_ISSUE_NUMBER}/comments`);
  });
});
