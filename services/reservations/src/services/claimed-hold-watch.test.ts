import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReservationHold } from "@mbe/types";
import { JOB_TYPES } from "../jobs/index.js";
import { createClaimedHoldWatch } from "./claimed-hold-watch.js";

const NOW = new Date("2026-12-15T18:00:00Z");
const holdUntil = (expiresAt: string) =>
  ({ id: "hold-1", venueId: "venue-1", expiresAt }) as ReservationHold;

describe("claimed hold watch (#14291)", () => {
  beforeEach(() => vi.useFakeTimers({ now: NOW }));
  afterEach(() => vi.useRealTimers());

  function build(current: ReservationHold | null) {
    const schedule = vi.fn().mockResolvedValue(undefined);
    const getHold = vi.fn().mockResolvedValue(current);
    const log = { warn: vi.fn() };
    return { schedule, getHold, log, watch: createClaimedHoldWatch({ schedule, getHold, log }) };
  }

  it("looks at a claimed hold just after it runs out", async () => {
    const { schedule, watch } = build(null);
    await watch.start(holdUntil("2026-12-15T18:10:00Z"));
    expect(schedule).toHaveBeenCalledWith(
      JOB_TYPES.HOLD_EXPIRY,
      { holdId: "hold-1", venueId: "venue-1" },
      601_000,
      expect.not.stringContaining(":")
    );
  });

  it("reads the hold when the time comes, which passes an ended one on", async () => {
    const { schedule, getHold, watch } = build(null);
    await watch.check({ holdId: "hold-1", venueId: "venue-1" });
    expect(getHold).toHaveBeenCalledWith("hold-1");
    expect(schedule).not.toHaveBeenCalled();
  });

  it("looks again later, under a new job id, when payment extended the hold", async () => {
    const { schedule, watch } = build(holdUntil("2026-12-15T18:15:00Z"));
    await watch.start(holdUntil("2026-12-15T18:10:00Z"));
    await watch.check({ holdId: "hold-1", venueId: "venue-1" });
    expect(schedule).toHaveBeenLastCalledWith(
      JOB_TYPES.HOLD_EXPIRY,
      { holdId: "hold-1", venueId: "venue-1" },
      901_000,
      expect.any(String)
    );
    expect(schedule.mock.calls[0]![3]).not.toBe(schedule.mock.calls[1]![3]);
  });

  it("does not fail the claim when the job cannot be scheduled", async () => {
    const { schedule, log, watch } = build(null);
    schedule.mockRejectedValueOnce(new Error("queue down"));
    await expect(watch.start(holdUntil("2026-12-15T18:10:00Z"))).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalled();
  });
});
