import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const config = JSON.parse(readFileSync(join(root, ".mcp.json"), "utf8"));

describe(".mcp.json", () => {
  // mcp__github__* is retired (gotchas.md, Claude Code Remote); the entry only
  // spent session context on an empty-token server (#10995).
  it("declares no github server", () => {
    expect(Object.keys(config.mcpServers)).not.toContain("github");
  });

  it("keeps the sentry and playwright servers", () => {
    expect(Object.keys(config.mcpServers)).toEqual(
      expect.arrayContaining(["sentry", "playwright"])
    );
  });
});
