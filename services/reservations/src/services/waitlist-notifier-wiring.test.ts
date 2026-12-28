import { describe, it, expect, vi } from "vitest";

const markNotified = vi.fn();
const expire = vi.fn();
const listSeatableNow = vi.fn();
const setNotifiedChannel = vi.fn().mockResolvedValue(null);
vi.mock("./waitlist.js", () => ({
  waitlistService: {
    expire: (...args: unknown[]) => expire(...args),
    listSeatableNow: (...args: unknown[]) => listSeatableNow(...args),
    listWaiting: vi.fn(),
    markNotified: (...args: unknown[]) => markNotified(...args),
    revertNotified: vi.fn(),
    setNotifiedChannel: (...args: unknown[]) => setNotifiedChannel(...args),
  },
}));

import { createDefaultWaitlistNotifier } from "./waitlist-notifier.js";

describe("createDefaultWaitlistNotifier wiring", () => {
  it("sends a position-update SMS to parties who moved up when a party is marked notified", async () => {
    const sendWaitlistPositionUpdate = vi.fn().mockResolvedValue(undefined);
    const sendWaitlistTableReady = vi.fn().mockResolvedValue(undefined);
    markNotified.mockImplementation(async (_id: string, onImproved: (c: unknown[]) => void) => {
      onImproved([
        {
          id: "b",
          venueId: "venue-1",
          guestPhone: "+2",
          guestName: "B",
          previousPosition: 2,
          newPosition: 1,
          estimatedWaitMinutes: 10,
        },
      ]);
      return { id: "a" };
    });
    const notifier = createDefaultWaitlistNotifier({
      smsAdapter: { sendWaitlistPositionUpdate, sendWaitlistTableReady },
      scheduler: { schedule: vi.fn().mockResolvedValue("job") },
    } as never);

    await notifier.notifyTableReady({
      id: "a",
      guestPhone: "+1",
      guestName: "A",
      venueId: "venue-1",
    });

    expect(sendWaitlistPositionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ guestPhone: "+2", position: 1 })
    );
  });

  it("sends no position-update SMS when scheduling the expiry fails and the party is reverted", async () => {
    const sendWaitlistPositionUpdate = vi.fn().mockResolvedValue(undefined);
    const sendWaitlistTableReady = vi.fn().mockResolvedValue(undefined);
    markNotified.mockImplementation(async (_id: string, onImproved: (c: unknown[]) => void) => {
      onImproved([
        {
          id: "b",
          venueId: "venue-1",
          guestPhone: "+2",
          guestName: "B",
          previousPosition: 2,
          newPosition: 1,
          estimatedWaitMinutes: 10,
        },
      ]);
      return { id: "a" };
    });
    const notifier = createDefaultWaitlistNotifier({
      smsAdapter: { sendWaitlistPositionUpdate, sendWaitlistTableReady },
      scheduler: { schedule: vi.fn().mockRejectedValue(new Error("redis down")) },
    } as never);

    await expect(
      notifier.notifyTableReady({ id: "a", guestPhone: "+1", guestName: "A", venueId: "venue-1" })
    ).rejects.toThrow("redis down");

    expect(sendWaitlistPositionUpdate).not.toHaveBeenCalled();
  });

  it("reports a changed queue when a party is called, put back or expires (#14358)", async () => {
    const onQueueChanged = vi.fn();
    const sendWaitlistTableReady = vi.fn().mockResolvedValue(undefined);
    const notifier = createDefaultWaitlistNotifier(
      {
        smsAdapter: { sendWaitlistPositionUpdate: vi.fn(), sendWaitlistTableReady },
        scheduler: { schedule: vi.fn().mockResolvedValue("job") },
      } as never,
      { onQueueChanged }
    );
    const party = { id: "a", guestPhone: "+1", guestName: "A", venueId: "venue-1" };
    markNotified.mockReset().mockResolvedValue({ id: "a" });

    await notifier.notifyTableReady(party);
    expect(onQueueChanged.mock.calls).toEqual([["venue-1"]]);

    sendWaitlistTableReady.mockRejectedValueOnce(new Error("twilio down"));
    await expect(notifier.notifyTableReady(party)).rejects.toThrow();
    expect(onQueueChanged).toHaveBeenCalledTimes(2);

    // Nobody is called next, but the expired party is gone.
    expire.mockResolvedValueOnce({ id: "a", venueId: "venue-1" });
    listSeatableNow.mockResolvedValueOnce([]);
    await notifier.handleExpiry({ waitlistEntryId: "a" });
    expect(onQueueChanged).toHaveBeenCalledTimes(3);

    expire.mockResolvedValueOnce(null);
    await notifier.handleExpiry({ waitlistEntryId: "a" });
    expect(onQueueChanged).toHaveBeenCalledTimes(3);
  });

  it("sends no position-update SMS when table-ready SMS fails and the party is reverted (#12989)", async () => {
    const sendWaitlistPositionUpdate = vi.fn().mockResolvedValue(undefined);
    const sendWaitlistTableReady = vi.fn().mockRejectedValue(new Error("twilio down"));
    markNotified.mockImplementation(async (_id: string, onImproved: (c: unknown[]) => void) => {
      onImproved([
        {
          id: "b",
          venueId: "venue-1",
          guestPhone: "+2",
          guestName: "B",
          previousPosition: 2,
          newPosition: 1,
          estimatedWaitMinutes: 10,
        },
      ]);
      return { id: "a" };
    });
    const notifier = createDefaultWaitlistNotifier({
      smsAdapter: { sendWaitlistPositionUpdate, sendWaitlistTableReady },
      scheduler: { schedule: vi.fn().mockResolvedValue("job") },
    } as never);

    await expect(
      notifier.notifyTableReady({ id: "a", guestPhone: "+1", guestName: "A", venueId: "venue-1" })
    ).rejects.toMatchObject({ code: "sms-delivery-failed" });

    expect(sendWaitlistPositionUpdate).not.toHaveBeenCalled();
  });

  it("wires emailAdapter fallback and persists notifiedChannel when SMS is null (#13793)", async () => {
    setNotifiedChannel.mockClear();
    const sendWaitlistTableReady = vi.fn().mockResolvedValue(undefined);
    markNotified.mockResolvedValueOnce({ id: "a" });
    const notifier = createDefaultWaitlistNotifier(
      {
        smsAdapter: null,
        scheduler: { schedule: vi.fn().mockResolvedValue("job") },
      } as never,
      {
        emailAdapter: { emailEnabled: true, sendWaitlistTableReady },
        getVenueName: async () => "The Oak Table",
      }
    );

    const result = await notifier.notifyTableReady({
      id: "a",
      guestPhone: "+1",
      guestName: "Alice",
      guestEmail: "alice@example.com",
      venueId: "venue-1",
    });

    expect(result).toBe(true);
    expect(sendWaitlistTableReady).toHaveBeenCalledWith({
      guestEmail: "alice@example.com",
      guestName: "Alice",
      venueName: "The Oak Table",
      waitlistEntryId: "a",
    });
    expect(setNotifiedChannel).toHaveBeenCalledWith("a", "email");
  });
});
