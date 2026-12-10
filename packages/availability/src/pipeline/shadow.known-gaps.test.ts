import type { DateRule } from "@mbe/types";
import { describe, expect, it, vi } from "vitest";
import { serviceDayInstant } from "../instant.js";
import type { BookingChannel, BookingSnapshot } from "../slots.js";
import type { TraceWindow } from "../trace-day.js";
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
 * Each test is named for its counterexample and asserts what happens today, so
 * fixing one turns it red and its exemption in `shadow.property.test.ts` must go.
 * `todo:` marks an open question, tracked in #11691. These are not `it.todo`:
 * the antipattern ratchet counts that as a test with no assertion.
 */
describe("known disagreements (#10476)", () => {
  it("todo: 17:00 inside a venue closure window 17:00-17:30: judge closed, pipeline blocked", () => {
    const snapshot = dinner([closure({ from: 1020, to: 1050 })]);
    expect(judgeReason(snapshot, 1020, "online")).toBe("code: judge closed, pipeline blocked");
    expect(traceReason(snapshot, 2)).toBe("trace: removed closure, pipeline unavailable blocked");
  });

  it("todo: phone 18:00 after Tonight closes at 17:30: judge closed, pipeline outside_service (same for an online off-grid time inside a block)", () => {
    const early = {
      kind: "tonight",
      targetKind: "venue",
      payload: { version: 1, closeAt: 1050 },
    };
    expect(judgeReason(dinner([early]), 1080, "phone")).toBe(
      "code: judge closed, pipeline outside_service"
    );
    expect(judgeReason(dinner([closure({ from: 1020, to: 1050 })]), 1035, "online")).toBe(
      "code: judge closed, pipeline outside_service"
    );
  });

  it("todo: 16:00, no service, whole-day closure: judge outside_service, pipeline closed", () => {
    expect(judgeReason(dinner([closure()]), 960, "phone")).toBe(
      "code: judge outside_service, pipeline closed"
    );
  });

  it("todo: online 18:30 (past last seating) with the 4-top taken: judge outside_service, pipeline no_table, though ADR-039 makes the late seating a guest's hard stop", () => {
    const taken = dinner([], {
      reservations: [
        {
          id: "r-1",
          tableId: "t-1",
          startTime: at(1080),
          endTime: at(1170),
          partySize: 2,
        },
      ],
    });
    expect(judgeReason(taken, 1110, "online")).toBe(
      "code: judge outside_service, pipeline no_table"
    );
    expect(judgeReason(dinner([], { settings: { maxPartySize: 1 } }), 1110, "online")).toBe(
      "code: judge outside_service, pipeline party_size"
    );
  });

  it("todo: party of 3 with maxPartySize 2: phone listSlots shows 17:00 open and online traceDay bookable, pipeline refuses on party_size", () => {
    const limited = dinner([], { settings: { maxPartySize: 2 } });
    const log = vi.fn<(mismatch: SlotShadowMismatch) => void>();
    shadowListSlots(limited, DAY, 3, "phone", NOW, log);
    expect(log.mock.calls[0]?.[0].reason).toBe(
      "slot: listSlots open, pipeline needs_override party_size"
    );
    expect(traceReason(limited, 3)).toBe("trace: bookable, pipeline unavailable party_size");
  });

  it("todo: party of 5 (no table fits) before the booking window: traceDay no_suitable_table, pipeline too_soon", () => {
    const window = { earliest: at(1440), latestLocalDate: null };
    expect(traceReason(dinner(), 5, "online", window)).toBe(
      "trace: removed no_suitable_table, pipeline unavailable too_soon"
    );
  });

  // Not an exemption: the properties never give the phone channel a window, and no caller does.
  it("todo: traceDay applies a booking window to the phone channel, which the pipeline skips", () => {
    const window = { earliest: at(1440), latestLocalDate: null };
    expect(traceReason(dinner(), 2, "phone", window)).toBe(
      "trace: removed before_earliest, pipeline available none"
    );
  });
});
