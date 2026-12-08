import type { Page } from "@playwright/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pinClock } from "../helpers/pin-clock.js";

const SESSION_KEY = "oidc.user:https://auth.example.test:client";

type InitScript = (iat: number) => void;

/** Runs the helper's init script against a stand-in for the browser's localStorage. */
async function pinAndLoad(now: Date, stored: Record<string, string>) {
  const setFixedTime = vi.fn();
  let runInitScript = () => {};
  const page = {
    clock: { setFixedTime },
    addInitScript: async (script: InitScript, arg: number) => {
      runInitScript = () => script(arg);
    },
  } as unknown as Page;

  const items = new Map(Object.entries(stored));
  const storage = Object.assign(Object.create(null), stored);
  Object.defineProperties(storage, {
    getItem: { value: (key: string) => items.get(key) ?? null },
    setItem: { value: (key: string, value: string) => void items.set(key, value) },
  });
  vi.stubGlobal("localStorage", storage);

  await pinClock(page, now);
  runInitScript();
  return { setFixedTime, items };
}

describe("pinClock", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the stored sign-in valid at a pinned time past its real expiry", async () => {
    // Run 47711479866: the session was minted before midnight, the clock pinned to 23:30 next day.
    const now = new Date("2026-12-07T23:30:00Z");
    const mintedExpiry = Date.parse("2026-12-07T23:18:00Z") / 1000;
    const { setFixedTime, items } = await pinAndLoad(now, {
      [SESSION_KEY]: JSON.stringify({
        access_token: "t",
        expires_at: mintedExpiry,
        profile: { sub: "s", exp: mintedExpiry },
      }),
      "mbe-hospitality-locale": "en-GB",
    });

    const user = JSON.parse(items.get(SESSION_KEY)!);
    expect(setFixedTime).toHaveBeenCalledWith(now);
    expect(user.expires_at).toBeGreaterThan(now.getTime() / 1000);
    expect(user.profile).toEqual({ sub: "s", iat: now.getTime() / 1000, exp: user.expires_at });
    expect(user.access_token).toBe("t");
    expect(items.get("mbe-hospitality-locale")).toBe("en-GB");
  });
});
