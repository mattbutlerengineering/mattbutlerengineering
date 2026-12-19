import { describe, it, expect } from "vitest";
import { findServersMissingWiringNote } from "../check-mcp-json-wiring-documented.mjs";

/**
 * `.mcp.json` grew a project-level `sentry` entry, but
 * docs/claude-reference.md kept describing Sentry as a user-level,
 * OAuth-login MCP with no mention of `.mcp.json` — the drift this check
 * catches.
 */
describe("findServersMissingWiringNote", () => {
  it("flags a server bullet that doesn't mention .mcp.json", () => {
    const findings = findServersMissingWiringNote({
      serverNames: ["sentry"],
      sectionText: "- **Sentry:** reads via the user-level OAuth MCP.",
    });
    expect(findings).toEqual(["sentry"]);
  });

  it("does not flag a server bullet that credits .mcp.json", () => {
    const findings = findServersMissingWiringNote({
      serverNames: ["sentry"],
      sectionText: "- **Sentry:** wired via `.mcp.json` with SENTRY_ACCESS_TOKEN.",
    });
    expect(findings).toEqual([]);
  });

  it("flags a server with no bullet at all", () => {
    const findings = findServersMissingWiringNote({
      serverNames: ["sentry"],
      sectionText: "- **Playwright:** wired via `.mcp.json`.",
    });
    expect(findings).toEqual(["sentry"]);
  });

  it("matches the server name case-insensitively", () => {
    const findings = findServersMissingWiringNote({
      serverNames: ["playwright"],
      sectionText: "- **Playwright:** wired via `.mcp.json`.",
    });
    expect(findings).toEqual([]);
  });
});
