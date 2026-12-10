import { describe, it, expect, vi } from "vitest";

const configs = vi.hoisted(() => [] as { path: string; emitTraceId?: boolean }[]);

vi.mock("./gen-route-factory.js", async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  createGenRoute: vi.fn((config: { path: string; emitTraceId?: boolean }) => {
    configs.push(config);
    return async () => {};
  }),
}));

import "./gen-agent.js";
import "./gen-form-fill.js";
import "./gen-onboarding.js";

describe("trace id opt-in (#11649)", () => {
  it.each(["/api/gen/agent", "/api/gen/form-fill", "/api/gen/onboarding"])(
    "%s sends the turn's trace id",
    (path) => {
      expect(configs.find((c) => c.path === path)?.emitTraceId).toBe(true);
    }
  );
});
