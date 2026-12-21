// Marketing E2E runs against a static `vite preview` bundle with no backend and
// `fullyParallel: true`, so raising workers in CI cuts wall time with zero shared
// state. Local runs keep one worker by default.
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveMarketingE2eWorkers } from "./playwright.config.js";

const KEY = "MARKETING_E2E_WORKERS";

afterEach(() => {
  delete process.env[KEY];
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function workersFromConfigWith(value: string | undefined) {
  vi.resetModules();
  if (value === undefined) vi.stubEnv(KEY, undefined);
  else vi.stubEnv(KEY, value);
  const mod = (await import("./playwright.config.js")) as { default: { workers?: number } };
  return mod.default.workers;
}

describe("marketing E2E worker count", () => {
  it("defaults to one worker when unset", () => {
    delete process.env[KEY];
    expect(resolveMarketingE2eWorkers()).toBe(1);
  });

  it("uses the workflow count when set to a valid positive integer", () => {
    process.env[KEY] = "2";
    expect(resolveMarketingE2eWorkers()).toBe(2);
  });

  it("falls back to one worker on invalid values", () => {
    for (const bad of ["", "0", "-1", "two", "2.5", " "]) {
      process.env[KEY] = bad;
      expect(resolveMarketingE2eWorkers(), `value ${JSON.stringify(bad)}`).toBe(1);
    }
  });

  it("caps at four workers for ubuntu-latest runners", () => {
    process.env[KEY] = "32";
    expect(resolveMarketingE2eWorkers()).toBe(4);
  });

  it("wires the resolved count into the exported Playwright config", async () => {
    expect(await workersFromConfigWith("2")).toBe(2);
    expect(await workersFromConfigWith(undefined)).toBe(1);
    expect(await workersFromConfigWith("bad")).toBe(1);
  });
});
