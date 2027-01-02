import { describe, expect, it, vi } from "vitest";
import { resetDemoSession } from "./demo-session.js";

vi.mock("./demo-venue-clone.js", () => ({
  createDemoClone: vi.fn(),
  deleteDemoClone: vi.fn(),
  newDemoSessionId: vi.fn(),
  resetDemoClone: vi.fn().mockResolvedValue(undefined),
}));

describe("resetDemoSession", () => {
  it("re-seeds the session clone and keeps the same venue", async () => {
    const { resetDemoClone } = await import("./demo-venue-clone.js");
    const prisma = {
      demoSession: {
        findUnique: vi.fn().mockResolvedValue({
          id: "sess_reset",
          venueId: "demo-session-sess_reset",
          expiresAt: new Date(Date.now() + 60_000),
        }),
        update: vi.fn().mockResolvedValue({
          id: "sess_reset",
          venueId: "demo-session-sess_reset",
          expiresAt: new Date(Date.now() + 60_000),
        }),
      },
    };
    const result = await resetDemoSession(
      {
        sessionId: "sess_reset",
        venueId: "demo-session-sess_reset",
        exp: Date.now() + 60_000,
      },
      prisma as never
    );
    expect(resetDemoClone).toHaveBeenCalledWith(prisma, "demo-session-sess_reset");
    expect(result?.venueId).toBe("demo-session-sess_reset");
  });
});
