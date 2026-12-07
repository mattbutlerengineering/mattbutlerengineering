import { describe, it, expect, vi } from "vitest";
import { registerServiceWorker } from "./register-service-worker";

describe("registerServiceWorker", () => {
  it("registers /sw.js at scope /", async () => {
    const register = vi.fn().mockResolvedValue(undefined);
    await expect(registerServiceWorker({ register })).resolves.toBe(true);
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });

  // A flaky network or blocked fetch of sw.js rejected with an unhandled
  // TypeError (Sentry MATTBUTLERENGINEERING-K); the site works without a worker.
  it("swallows a failed registration instead of leaving an unhandled rejection", async () => {
    const register = vi.fn().mockRejectedValue(new TypeError("Failed to register a ServiceWorker"));
    await expect(registerServiceWorker({ register })).resolves.toBe(false);
  });

  it("does nothing when the browser has no service worker support", async () => {
    await expect(registerServiceWorker(undefined)).resolves.toBe(false);
  });
});
