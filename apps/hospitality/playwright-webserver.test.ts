// #10009: how the suite's app is SERVED is a direct minutes lever on
// `e2e-screenshots.yml`, the repo's largest unbarred single-job line.
//
// That workflow runs the whole 925-test suite with no backend on ONE runner,
// 96% of it in `Run E2E tests` (33.9m of 35.3m, run 49150875603). Every test
// gets a fresh browser context, so every `goto` re-fetches the module graph
// with a cold HTTP cache. Served by `vite dev` that graph is **267 requests**
// of on-demand-transformed ES modules; served by `vite preview` over the
// production bundle it is **26**. Measured on this repo's own checkout, 12
// cold navigations to `/hospitality/` each: dev median **1898 ms**, preview
// median **1252 ms** — **-646 ms per navigation (-34%)** for the same
// rendered page (`login-prompt` present, one "Sign In" button, zero console
// errors under both).
//
// It cannot be the default. `e2e.yml`'s real-backend shards build only
// `@mbe/hospitality^...` — the CARET form, which builds the app's
// dependencies and NOT the app — so there is no `dist/` for preview to serve
// there, and a local `pnpm test:e2e` wants the dev server it already has.
// So preview is opt-in per workflow, exactly as the worker count is.
//
// Unmocked `/api/v1/*` calls behave identically under both: vite resolves
// `preview.proxy` from `server.proxy`, and both servers answer a dead
// upstream with `502 text/plain` (measured on this checkout). That is the
// whole reason this is a serving change and not a behaviour change.
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveE2eWebServer } from "./playwright.config.js";

const KEY = "HOSPITALITY_E2E_PREVIEW";

afterEach(() => {
  delete process.env[KEY];
  vi.unstubAllEnvs();
  vi.resetModules();
});

/**
 * Re-import the config with `HOSPITALITY_E2E_PREVIEW` set to `value`, so the
 * assertion sees the `webServer` Playwright sees. It is evaluated once at
 * import, so the module cache has to be dropped first — and for the same
 * reason `expect(config.webServer).toEqual(resolveE2eWebServer())` would NOT
 * catch an unwired config: both sides would be the resolver.
 */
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

describe("hospitality E2E web server by workflow (#10009)", () => {
  it("defaults to the dev server, so e2e.yml's shards and local runs are unchanged", () => {
    delete process.env[KEY];
    const server = resolveE2eWebServer();
    expect(server.command).toContain("dev");
    expect(server.command).not.toContain("preview");
    // The real-backend shards have no `dist/` to serve: they build
    // `@mbe/hospitality^...`, which excludes the app itself.
    expect(server.reuseExistingServer).toBe(true);
  });

  it("serves the production bundle when the workflow opts in", () => {
    process.env[KEY] = "1";
    const server = resolveE2eWebServer();
    // `pnpm exec vite preview`, never `pnpm preview -- --port`: pnpm forwards
    // the `--` literally and vite then ignores the flags (the
    // playwright.visual.config.ts lesson).
    expect(server.command).toContain("pnpm exec vite preview");
    expect(server.command).toContain("--port 3002");
    expect(server.command).toContain("--strictPort");
  });

  it("builds the commit under test before serving it", () => {
    // Preview serves `dist/` as it finds it. Without a build in the command,
    // the suite would silently test whatever bundle the previous step left —
    // and the VITE_* env is baked at BUILD time, so the build has to run
    // inside this command, where it inherits the test step's env.
    process.env[KEY] = "1";
    const server = resolveE2eWebServer();
    expect(server.command).toMatch(/vite build\s*&&\s*pnpm exec vite preview/);
  });

  it("never reuses an existing server in preview mode", () => {
    // A dev server already on :3002 would be reused, the build would never
    // run, and the suite would pass against a stale or dev-served bundle
    // while reporting preview timings. Fail loudly instead.
    process.env[KEY] = "1";
    expect(resolveE2eWebServer().reuseExistingServer).toBe(false);
  });

  it("gives preview's startup a budget that covers its build", () => {
    // Not a flake allowance: the preview command does strictly MORE work
    // before the URL answers (a `vite build`), so its startup budget matches
    // the identical build+preview command in playwright.visual.config.ts.
    // The dev branch keeps its own, untouched.
    delete process.env[KEY];
    const dev = resolveE2eWebServer();
    process.env[KEY] = "1";
    const preview = resolveE2eWebServer();
    expect(preview.timeout).toBeGreaterThan(dev.timeout);
    expect(preview.timeout).toBe(180_000);
    expect(dev.timeout).toBe(60_000);
  });

  it("treats anything but an explicit opt-in as the dev server", () => {
    // An unexpanded `${{ }}`, a typo or a stray empty string must not flip a
    // real-backend shard onto a bundle that does not exist there.
    for (const bad of ["", "0", "false", "no", " ", "true"]) {
      process.env[KEY] = bad;
      expect(resolveE2eWebServer().command, `value ${JSON.stringify(bad)}`).toContain("dev");
    }
  });

  it("hands the resolved server to Playwright, not a literal", async () => {
    // The point of the whole change. Without this, reverting
    // `webServer: resolveE2eWebServer()` to the old literal leaves every
    // other case here green while the saving silently evaporates.
    expect((await webServerFromConfigWith("1"))?.command).toContain("vite preview");
    expect((await webServerFromConfigWith(undefined))?.command).not.toContain("preview");
  });

  it("keeps the same URL under both, so no spec's baseURL moves", async () => {
    const dev = await webServerFromConfigWith(undefined);
    const preview = await webServerFromConfigWith("1");
    expect(preview?.url).toBe(dev?.url);
  });
});
