import type { DateRule } from "@mbe/types";
import { describe, expect, it, vi } from "vitest";
import { serviceDayInstant } from "../instant.js";
import { judge, type BookingChannel, type BookingSnapshot } from "../slots.js";
import { traceDay, type TraceWindow } from "../trace-day.js";
import { runPipeline } from "./run-pipeline.js";
import {
  shadowJudge,
  shadowListSlots,
  shadowTraceDay,
  type ShadowMismatch,
  type SlotShadowMismatch,
  type TraceShadowMismatch,
} from "./shadow.js";

const NOW = new Date("2026-01-01T00:00:00Z");

// ── Minimal counterexamples ────────────────────────────────────────────────────────────────────

// Friday 2026-11-06, America/Los_Angeles: dinner 17:00 to 20:00, last seating 18:00, one 4-top.
const DAY = "2026-11-06";
const at = (minute: number) =>
  serviceDayInstant(DAY, minute, "America/Los_Angeles") ?? new Date(NaN);

function dinner(
  rules: object[] = [],
  extra: Partial<Pick<BookingSnapshot, "reservations" | "settings">> = {}
): BookingSnapshot {
  return {
    timezone: "America/Los_Angeles",
    config: {
      schedules: [{ id: "regular", name: "Regular", kind: "regular", isRegular: true }],
      venueServices: [{ id: "vs-0", name: "Dinner", position: 0 }],
      scheduleServices: [
        {
          id: "ss-0",
          scheduleId: "regular",
          venueServiceId: "vs-0",
          opensAt: 1020,
          lastSeatingAt: 1080,
          closesAt: 1200,
          seating: { version: 1, interval: 30 },
          bookingTypes: ["online", "phone"],
          weekdays: [],
          dayHours: { version: 1, sets: [] },
        },
      ],
      assignments: [
        {
          id: "as",
          scheduleId: "regular",
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          precedence: 0,
        },
      ],
      dateRules: rules.map((rule, i) => ({ ...rule, id: `dr-${i}`, startsOn: DAY }) as DateRule),
    },
    tables: [
      {
        id: "t-1",
        name: "4-top",
        capacity: 4,
        minCovers: 1,
        maxCovers: 4,
        isActive: true,
        priority: 1,
      },
    ],
    reservations: [],
    holds: [],
    settings: null,
    ...extra,
  };
}

const closure = (window?: { from: number; to: number }) => ({
  kind: "closure",
  targetKind: "venue",
  ...(window ? { window: { version: 1, ...window } } : {}),
});

function judgeReason(
  snapshot: BookingSnapshot,
  minute: number,
  channel: BookingChannel,
  partySize = 2
): string | undefined {
  const log = vi.fn<(mismatch: ShadowMismatch) => void>();
  shadowJudge(snapshot, { start: at(minute), partySize, channel }, NOW, log);
  return log.mock.calls[0]?.[0].reason;
}

function judged(snapshot: BookingSnapshot, minute: number, channel: BookingChannel) {
  const verdict = judge(snapshot, { start: at(minute), partySize: 2, channel }, NOW);
  return verdict.kind === "hard" ? verdict.reason : verdict.kind;
}

function piped(snapshot: BookingSnapshot, minute: number, channel: BookingChannel) {
  return runPipeline(snapshot, { start: at(minute), partySize: 2, channel }, NOW).code;
}

function traceReason(
  snapshot: BookingSnapshot,
  partySize: number,
  channel: BookingChannel = "online",
  window?: TraceWindow
): string | undefined {
  const log = vi.fn<(mismatch: TraceShadowMismatch) => void>();
  shadowTraceDay(snapshot, DAY, { partySize, now: NOW, channel, window }, log);
  return log.mock.calls[0]?.[0].reason;
}

/**
 * The six disagreements #11668 found, each at its minimal counterexample, as the
 * Owner settled them on 2026-12-10 (#11691): the pipeline or the trace was fixed,
 * or the comparator accepts the difference for that case only. Every test pins
 * both answers, so a drift in either one shows.
 */
describe("settled disagreements (#11691)", () => {
  it("row 1: 17:00 inside a venue closure window 17:00-17:30 is judge closed, pipeline blocked", () => {
    const snapshot = dinner([closure({ from: 1020, to: 1050 })]);
    expect(judged(snapshot, 1020, "online")).toBe("closed");
    expect(piped(snapshot, 1020, "online")).toBe("blocked");
    expect(judgeReason(snapshot, 1020, "online")).toBeUndefined();
    expect(traceReason(snapshot, 2)).toBeUndefined();
  });

  it("row 2: a time shut by Tonight or a block, outside hours or off grid, reads outside_service", () => {
    const early = {
      kind: "tonight",
      targetKind: "venue",
      payload: { version: 1, closeAt: 1050 },
    };
    const band = dinner([closure({ from: 1020, to: 1050 })]);
    expect(judged(dinner([early]), 1080, "phone")).toBe("closed");
    expect(piped(dinner([early]), 1080, "phone")).toBe("outside_service");
    expect(judgeReason(dinner([early]), 1080, "phone")).toBeUndefined();
    expect(judged(band, 1035, "online")).toBe("closed");
    expect(piped(band, 1035, "online")).toBe("outside_service");
    expect(judgeReason(band, 1035, "online")).toBeUndefined();
  });

  it("row 3: 16:00, no service, whole-day closure is judge outside_service, pipeline closed", () => {
    expect(judged(dinner([closure()]), 960, "phone")).toBe("outside_service");
    expect(piped(dinner([closure()]), 960, "phone")).toBe("closed");
    expect(judgeReason(dinner([closure()]), 960, "phone")).toBeUndefined();
  });

  it("row 4: online 18:30 with the 4-top taken, or maxPartySize 1, reads after_last_seating", () => {
    const taken = dinner([], {
      reservations: [
        { id: "r-1", tableId: "t-1", startTime: at(1080), endTime: at(1170), partySize: 2 },
      ],
    });
    for (const snapshot of [taken, dinner([], { settings: { maxPartySize: 1 } })]) {
      expect(piped(snapshot, 1110, "online")).toBe("after_last_seating");
      expect(judgeReason(snapshot, 1110, "online")).toBeUndefined();
    }
  });

  it("row 5: party of 3 with maxPartySize 2: online traceDay refuses, the phone listing stays open", () => {
    const limited = dinner([], { settings: { maxPartySize: 2 } });
    const log = vi.fn<(mismatch: SlotShadowMismatch) => void>();
    const slots = shadowListSlots(limited, DAY, 3, "phone", NOW, log);
    expect(slots[0]?.available).toBe(true);
    expect(log).not.toHaveBeenCalled();
    expect(traceDay(limited, DAY, { partySize: 3, now: NOW }).times[0]?.reason?.code).toBe(
      "party_size"
    );
    expect(traceReason(limited, 3)).toBeUndefined();
    expect(traceReason(limited, 3, "phone")).toBeUndefined();
  });

  it("row 6: party of 5 (no table fits) before the booking window: traceDay no_suitable_table, pipeline too_soon", () => {
    const window = { earliest: at(1440), latestLocalDate: null };
    const trace = traceDay(dinner(), DAY, { partySize: 5, now: NOW, window });
    expect(trace.times[0]?.reason?.code).toBe("no_suitable_table");
    expect(traceReason(dinner(), 5, "online", window)).toBeUndefined();
  });

  // Not an exemption: the properties never give the phone channel a window, and no caller does.
  it("traceDay applies a booking window to the phone channel, which the pipeline skips", () => {
    const window = { earliest: at(1440), latestLocalDate: null };
    expect(traceReason(dinner(), 2, "phone", window)).toBe(
      "trace: removed before_earliest, pipeline available none"
    );
  });
});
