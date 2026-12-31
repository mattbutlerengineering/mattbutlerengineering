import { describe, it, expect, vi } from "vitest";
import { runLapsedGuestScan } from "./lapsed-guest-scan.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(n: number): Date {
  return new Date(Date.now() - n * DAY_MS);
}

function makeGuest(overrides: Record<string, unknown> = {}) {
  return {
    id: "guest-1",
    name: "Jane Doe",
    email: "jane@example.com",
    phone: "+15551234567",
    communicationPreference: "both",
    unsubscribed: false,
    reservations: [] as { startTime: Date }[],
    ...overrides,
  };
}

function makeDeps(guests: ReturnType<typeof makeGuest>[] = []) {
  return {
    findGuestsForScan: vi.fn().mockResolvedValue(guests),
    emitLapsingGuests: vi.fn(),
  };
}

describe("runLapsedGuestScan", () => {
  it("returns empty array and does not emit when no guests are lapsing", async () => {
    const deps = makeDeps([
      makeGuest({
        reservations: [
          { startTime: daysAgo(20) },
          { startTime: daysAgo(13) },
          { startTime: daysAgo(6) },
        ],
      }),
    ]);

    const result = await runLapsedGuestScan("venue-1", deps);
    expect(result).toHaveLength(0);
    expect(deps.emitLapsingGuests).not.toHaveBeenCalled();
  });

  it("detects lapsing guest and emits SSE event", async () => {
    const deps = makeDeps([
      makeGuest({
        reservations: [
          { startTime: daysAgo(35) },
          { startTime: daysAgo(28) },
          { startTime: daysAgo(21) },
        ],
      }),
    ]);

    const result = await runLapsedGuestScan("venue-1", deps);
    expect(result).toHaveLength(1);
    const [lapsingGuest] = result;
    if (!lapsingGuest) throw new Error("expected a lapsing guest");
    expect(lapsingGuest.guestId).toBe("guest-1");
    expect(lapsingGuest.name).toBe("Jane Doe");
    expect(lapsingGuest.daysOverdue).toBeGreaterThan(0);
    expect(deps.emitLapsingGuests).toHaveBeenCalledWith("venue-1", result);
  });

  it("counts days since the last visit and days overdue in whole days", async () => {
    // Weekly visits, last one 20.4 days ago: 6.4 days past two usual gaps.
    const deps = makeDeps([
      makeGuest({
        reservations: [
          { startTime: daysAgo(34.4) },
          { startTime: daysAgo(27.4) },
          { startTime: daysAgo(20.4) },
        ],
      }),
    ]);

    const [lapsingGuest] = await runLapsedGuestScan("venue-1", deps);

    expect(lapsingGuest?.daysSinceLastVisit).toBe(20);
    expect(lapsingGuest?.daysOverdue).toBe(6);
  });

  it("skips guests with transactional_only communication preference for winback but still lists them", async () => {
    const deps = makeDeps([
      makeGuest({
        communicationPreference: "transactional_only",
        reservations: [
          { startTime: daysAgo(35) },
          { startTime: daysAgo(28) },
          { startTime: daysAgo(21) },
        ],
      }),
    ]);

    const result = await runLapsedGuestScan("venue-1", deps);
    expect(result).toHaveLength(1);
    const [lapsingGuest] = result;
    if (!lapsingGuest) throw new Error("expected a lapsing guest");
    expect(lapsingGuest.communicationPreference).toBe("transactional_only");
    expect(lapsingGuest.canReceiveWinBack).toBe(false);
  });

  it("marks an unsubscribed guest as not able to receive a win-back (#15417)", async () => {
    const deps = makeDeps([
      makeGuest({
        unsubscribed: true,
        reservations: [
          { startTime: daysAgo(35) },
          { startTime: daysAgo(28) },
          { startTime: daysAgo(21) },
        ],
      }),
    ]);

    const result = await runLapsedGuestScan("venue-1", deps);

    expect(result).toEqual([expect.objectContaining({ canReceiveWinBack: false })]);
  });

  it("handles multiple guests with mixed lapse status", async () => {
    const deps = makeDeps([
      makeGuest({
        id: "guest-1",
        reservations: [
          { startTime: daysAgo(35) },
          { startTime: daysAgo(28) },
          { startTime: daysAgo(21) },
        ],
      }),
      makeGuest({
        id: "guest-2",
        reservations: [
          { startTime: daysAgo(20) },
          { startTime: daysAgo(13) },
          { startTime: daysAgo(6) },
        ],
      }),
    ]);

    const result = await runLapsedGuestScan("venue-1", deps);
    expect(result).toHaveLength(1);
    const [lapsingGuest] = result;
    if (!lapsingGuest) throw new Error("expected a lapsing guest");
    expect(lapsingGuest.guestId).toBe("guest-1");
  });
});
