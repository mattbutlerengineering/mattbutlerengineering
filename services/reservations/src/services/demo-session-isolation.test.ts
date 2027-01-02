import { describe, expect, it } from "vitest";
import { demoUserSub, mintDemoSessionToken, readDemoSessionToken } from "./demo-session-token.js";
import { isDemoUserSub } from "./demo-session-token.js";

describe("demo session isolation contracts", () => {
  it("binds a token to one venue and never to a real venue id the caller names", () => {
    const token = mintDemoSessionToken({
      sessionId: "sess_iso",
      venueId: "demo-session-sess_iso",
      exp: Date.now() + 60_000,
    });
    const claims = readDemoSessionToken(token);
    expect(claims?.venueId).toBe("demo-session-sess_iso");
    expect(claims?.venueId).not.toBe("real-venue");
    expect(demoUserSub(claims!.sessionId)).toBe("demo:sess_iso");
    expect(isDemoUserSub("auth0|real-user")).toBe(false);
  });
});
