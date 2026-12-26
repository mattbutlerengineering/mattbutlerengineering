import { describe, expect, it } from "vitest";
import { readWorkspaceConfig } from "./helpers/workspace-config.mjs";

const workspace = readWorkspaceConfig();

/**
 * GHSA-gcqx-w48m-w2h4 (deepmerge prototype poisoning). `pnpm audit --json`
 * reports patched_versions `<0.0.0`: no fixed release exists, so an override
 * cannot clear it. Dev-tooling-only path (vite-plugin-pwa > workbox-build).
 */
describe("deepmerge advisory ignore (#8123)", () => {
  it("ignores GHSA-gcqx-w48m-w2h4 and keeps the other ignores", () => {
    const ignored = workspace.audit?.ignore ?? [];
    expect(ignored).toContain("GHSA-gcqx-w48m-w2h4");
    expect(ignored).toContain("GHSA-mrhx-c7xc-m3w5");
  });
});
