// Gen E2E serves the production bundle in CI via `GEN_E2E_PREVIEW=1` (matching
// apps/hospitality/playwright.config.ts), cutting cold module-graph navigations
// while local runs keep `pnpm dev`.
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveGenE2eWebServer } from "./playwright.config.js";

const KEY = "GEN_E2E_PREVIEW";

afterEach(() => {
  delete process.env[KEY];
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function webServerFromConfigWith(value: string | undefined) {
  vi.resetModules();
  vi.stubEnv(KEY, value as string | undefined);
  const mod = (await import("./playwright.config.js")) as {
    default: {
      webServer?: {
        command: string;
        url?: string;
        reuseExistingServer?: boolean;
        timeout?: number;
      };
    };
  };
  return mod.default.webServer;
}

describe("gen E2E web server mode", () => {
  it("defaults to the dev server when unset", () => {
    delete process.env[KEY];
    const server = resolveGenE2eWebServer();
    expect(server.command).toContain("dev");
    expect(server.command).not.toContain("preview");
    expect(server.timeout).toBe(60_000);
  });

  it("builds and serves the production bundle when GEN_E2E_PREVIEW=1", () => {
    process.env[KEY] = "1";
    const server = resolveGenE2eWebServer();
    expect(server.command).toMatch(/vite build\s*&&\s*pnpm exec vite preview/);
    expect(server.command).toContain("--port 3005");
    expect(server.command).toContain("--strictPort");
    expect(server.reuseExistingServer).toBe(false);
    expect(server.timeout).toBe(180_000);
  });

  it("treats any non-'1' value as the dev server", () => {
    for (const bad of ["", "0", "false", "true", " "]) {
      process.env[KEY] = bad;
      expect(resolveGenE2eWebServer().command, `value ${JSON.stringify(bad)}`).toContain("dev");
    }
  });

  it("wires resolveGenE2eWebServer() into the exported Playwright config", async () => {
    const dev = await webServerFromConfigWith(undefined);
    const preview = await webServerFromConfigWith("1");
    expect(preview?.command).toContain("vite preview");
    expect(dev?.command).not.toContain("preview");
    expect(preview?.url).toBe(dev?.url);
  });
});
