import { describe, expect, it, vi } from "vitest";
import { suppressDemoWaitlistNotifier } from "./demo-waitlist-notifier.js";
import type { WaitlistNotifier } from "./waitlist-notifier.js";
import { runWithVenueContext } from "./venue-context-store.js";

function innerNotifier(): WaitlistNotifier {
  return {
    notifyAdded: vi.fn().mockResolvedValue(undefined),
    notifyPositionUpdate: vi.fn().mockResolvedValue(undefined),
    notifyTableReady: vi.fn().mockResolvedValue(true),
    notifyTimeWaitlistOffer: vi.fn().mockResolvedValue(undefined),
    handleExpiry: vi.fn().mockResolvedValue(undefined),
  };
}

describe("suppressDemoWaitlistNotifier", () => {
  it("does not send waitlist messages for a demo venue", async () => {
    const inner = innerNotifier();
    const notifier = suppressDemoWaitlistNotifier(inner);

    await runWithVenueContext("demo-session-abc", async () => {
      await notifier.notifyAdded({
        id: "w1",
        guestPhone: "+12065550100",
        guestName: "Ada",
        position: 1,
        estimatedWaitMinutes: 10,
      });
      await notifier.notifyPositionUpdate({
        id: "w1",
        guestPhone: "+12065550100",
        guestName: "Ada",
        previousPosition: 2,
        newPosition: 1,
        estimatedWaitMinutes: 5,
      });
    });

    await expect(
      notifier.notifyTableReady({
        id: "w1",
        guestPhone: "+12065550100",
        guestName: "Ada",
        venueId: "demo-session-abc",
      })
    ).resolves.toBe(true);

    expect(inner.notifyAdded).not.toHaveBeenCalled();
    expect(inner.notifyPositionUpdate).not.toHaveBeenCalled();
    expect(inner.notifyTableReady).not.toHaveBeenCalled();
  });

  it("still sends waitlist messages for a real venue", async () => {
    const inner = innerNotifier();
    const notifier = suppressDemoWaitlistNotifier(inner);
    await notifier.notifyTableReady({
      id: "w1",
      guestPhone: "+12065550100",
      guestName: "Ada",
      venueId: "venue-real",
    });
    expect(inner.notifyTableReady).toHaveBeenCalledOnce();
  });
});
