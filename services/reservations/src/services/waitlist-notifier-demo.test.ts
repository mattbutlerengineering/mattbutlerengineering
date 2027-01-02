import { describe, expect, it, vi } from "vitest";
import { createWaitlistNotifier, type WaitlistNotifierDeps } from "./waitlist-notifier.js";
import { runWithVenueContext } from "./venue-context-store.js";

function setup() {
  const sms = {
    sendWaitlistAdded: vi.fn(),
    sendWaitlistPositionUpdate: vi.fn(),
    sendWaitlistTableReady: vi.fn(),
  };
  const markNotified = vi.fn().mockResolvedValue({ id: "w1", positionChanges: [] });
  const notifier = createWaitlistNotifier({
    smsAdapter: sms,
    markNotified,
  } as unknown as WaitlistNotifierDeps);
  return { sms, markNotified, notifier };
}

const guest = { id: "w1", guestPhone: "+12065550100", guestName: "Ada" };

describe("waitlist notifier on a demo venue", () => {
  it("texts nobody", async () => {
    const { sms, notifier } = setup();

    await runWithVenueContext("demo-session-abc", async () => {
      await notifier.notifyAdded({ ...guest, position: 1, estimatedWaitMinutes: 10 });
      await notifier.notifyPositionUpdate({
        ...guest,
        previousPosition: 9,
        newPosition: 1,
        estimatedWaitMinutes: 5,
      });
    });

    expect(sms.sendWaitlistAdded).not.toHaveBeenCalled();
    expect(sms.sendWaitlistPositionUpdate).not.toHaveBeenCalled();
  });

  it("still marks the party notified, so the host stand can go on", async () => {
    const { sms, markNotified, notifier } = setup();

    const notified = await notifier.notifyTableReady({ ...guest, venueId: "demo-session-abc" });

    expect(notified).toBe(true);
    expect(markNotified).toHaveBeenCalledWith("w1");
    expect(sms.sendWaitlistTableReady).not.toHaveBeenCalled();
  });
});
