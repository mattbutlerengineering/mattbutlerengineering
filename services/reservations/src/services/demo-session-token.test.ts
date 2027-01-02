import { describe, expect, it } from "vitest";
import {
  DEMO_TOKEN_PREFIX,
  isDemoToken,
  mintDemoSessionToken,
  readDemoSessionToken,
} from "./demo-session-token.js";

describe("demo session tokens", () => {
  it("round-trips a signed token and rejects a tampered one", () => {
    const token = mintDemoSessionToken({
      sessionId: "sess_1",
      venueId: "venue_demo_1",
      exp: Date.now() + 60_000,
    });
    expect(isDemoToken(token)).toBe(true);
    expect(token.startsWith(DEMO_TOKEN_PREFIX)).toBe(true);
    expect(readDemoSessionToken(token)).toEqual({
      sessionId: "sess_1",
      venueId: "venue_demo_1",
      exp: expect.any(Number),
    });

    const tampered = `${token.slice(0, -2)}aa`;
    expect(readDemoSessionToken(tampered)).toBeNull();
  });

  it("rejects an expired token", () => {
    const token = mintDemoSessionToken({
      sessionId: "sess_1",
      venueId: "venue_demo_1",
      exp: Date.now() + 1_000,
    });
    expect(readDemoSessionToken(token, Date.now() + 5_000)).toBeNull();
  });
});
