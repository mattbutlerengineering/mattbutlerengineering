/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import {
  clearDemoSession,
  isDemoSessionActive,
  readDemoSession,
  writeDemoSession,
} from "./demo-session.js";

describe("demo session storage", () => {
  afterEach(() => {
    clearDemoSession();
  });

  it("round-trips a live session and drops an expired one", () => {
    writeDemoSession({
      token: "mbe_demo_x",
      sessionId: "s1",
      venueId: "demo-session-s1",
      slug: "demo-s1",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(isDemoSessionActive()).toBe(true);
    expect(readDemoSession()?.venueId).toBe("demo-session-s1");

    writeDemoSession({
      token: "mbe_demo_x",
      sessionId: "s1",
      venueId: "demo-session-s1",
      slug: "demo-s1",
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
    });
    expect(readDemoSession()).toBeNull();
  });
});
