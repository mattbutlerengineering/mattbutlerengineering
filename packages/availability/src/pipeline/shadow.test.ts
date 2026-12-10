import type { AvailabilityConfig } from "@mbe/types";
import { describe, expect, it, vi } from "vitest";
import { listSlots, type BookingSnapshot, type Slot, type Verdict } from "../slots.js";
import { runPipeline, type PipelineResult } from "./run-pipeline.js";
import { traceDay, type TracedTime } from "../trace-day.js";
import {
  pipelineDisagreement,
  shadowJudge,
  shadowListSlots,
  shadowTraceDay,
  slotDisagreement,
  traceDisagreement,
} from "./shadow.js";

const NOW = new Date("2026-11-06T12:00:00Z");

const CONFIG: AvailabilityConfig = {
  schedules: [{ id: "regular", name: "Regular", kind: "regular", isRegular: true }],
  venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
  scheduleServices: [
    {
      id: "dinner",
      scheduleId: "regular",
      venueServiceId: "vs-dinner",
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
    { id: "as", scheduleId: "regular", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
  ],
  dateRules: [],
};

const snapshot: BookingSnapshot = {
  timezone: "America/Los_Angeles",
  config: CONFIG,
  tables: [
    {
      id: "t-4",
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
};

const start = (hhmm: string) => new Date(`2026-11-07T${hhmm}:00Z`); // 17:00 PST = 01:00Z next day
const online = (utc: string) => ({ start: start(utc), partySize: 2, channel: "online" as const });

const result = (r: Partial<PipelineResult>): PipelineResult => ({
  outcome: "available",
  softLimits: [],
  serviceDate: "2026-11-06",
  minute: 1020,
  steps: [],
  ...r,
});

describe("pipelineDisagreement", () => {
  it("accepts matching outcomes", () => {
    expect(pipelineDisagreement({ kind: "ok" }, result({}), "online")).toBeNull();
    const soft: Verdict = { kind: "soft", limits: ["pacing"] };
    expect(
      pipelineDisagreement(
        soft,
        result({ outcome: "needs_override", softLimits: ["pacing"] }),
        "phone"
      )
    ).toBeNull();
    expect(
      pipelineDisagreement(
        { kind: "ok_with_override", limits: ["pacing"] },
        result({ softLimits: ["pacing"], overridden: ["pacing"] }),
        "phone"
      )
    ).toBeNull();
  });

  it("accepts the one intended difference: past last seating online", () => {
    expect(
      pipelineDisagreement(
        { kind: "hard", reason: "outside_service" },
        result({ outcome: "unavailable", code: "after_last_seating" }),
        "online"
      )
    ).toBeNull();
  });

  it("expects a guest soft limit as unavailable and a phone one as needs_override", () => {
    const soft: Verdict = { kind: "soft", limits: ["pacing"] };
    const refused = result({ outcome: "unavailable", code: "pacing", softLimits: ["pacing"] });
    const asking = result({ outcome: "needs_override", code: "pacing", softLimits: ["pacing"] });
    expect(pipelineDisagreement(soft, refused, "online")).toBeNull();
    expect(pipelineDisagreement(soft, refused, "phone")).toMatch(/outcome/);
    expect(pipelineDisagreement(soft, asking, "online")).toMatch(/outcome/);
  });

  it("reports a hard stop behind a guest soft limit, even with the same soft limits", () => {
    const soft: Verdict = { kind: "soft", limits: ["party_size"] };
    for (const code of ["no_table", "blocked", "outside_service", "members_only"] as const) {
      const stopped = result({ outcome: "unavailable", code, softLimits: ["party_size"] });
      expect(pipelineDisagreement(soft, stopped, "online")).toBe(
        `code: judge soft, pipeline ${code}`
      );
    }
  });

  it("reports an outcome mismatch and a soft-limit mismatch", () => {
    expect(
      pipelineDisagreement(
        { kind: "ok" },
        result({ outcome: "unavailable", code: "closed" }),
        "online"
      )
    ).toMatch(/outcome/);
    expect(
      pipelineDisagreement(
        { kind: "soft", limits: ["pacing"] },
        result({ outcome: "needs_override", softLimits: ["party_size"] }),
        "phone"
      )
    ).toMatch(/limits/);
  });

  it("reports a hard refusal whose code does not map from the legacy reason", () => {
    expect(
      pipelineDisagreement(
        { kind: "hard", reason: "table_blocked" },
        result({ outcome: "unavailable", code: "closed" }),
        "phone"
      )
    ).toMatch(/code/);
  });
});

/** The comparisons the Owner widened (#11691): each accepts its own case and nothing beside it. */
describe("widened comparisons", () => {
  const refused = (r: Partial<PipelineResult>) => result({ outcome: "unavailable", ...r });
  const shut: Verdict = { kind: "hard", reason: "closed" };
  const paused: Verdict = { kind: "hard", reason: "booking_closed" };
  const outside: Verdict = { kind: "hard", reason: "outside_service" };

  it("accepts blocked for a shut time, and never for another reason", () => {
    for (const legacy of [shut, paused]) {
      expect(pipelineDisagreement(legacy, refused({ code: "blocked" }), "online")).toBeNull();
    }
    expect(pipelineDisagreement(outside, refused({ code: "blocked" }), "online")).toMatch(/code/);
    expect(pipelineDisagreement({ kind: "ok" }, refused({ code: "blocked" }), "online")).toMatch(
      /outcome/
    );
  });

  it("accepts a seating-times refusal for a shut time only from gate 5", () => {
    for (const code of ["outside_service", "after_last_seating"] as const) {
      const early = refused({ code, stoppedAt: 5 });
      expect(pipelineDisagreement(shut, early, "online")).toBeNull();
      expect(pipelineDisagreement(paused, early, "online")).toBeNull();
      expect(pipelineDisagreement(shut, refused({ code, stoppedAt: 8 }), "online")).toMatch(/code/);
    }
  });

  it("accepts a shut-day code for outside_service only when no service covers the time", () => {
    for (const code of ["closed", "booking_off"] as const) {
      expect(pipelineDisagreement(outside, refused({ code }), "phone")).toBeNull();
      const served = refused({ code, venueServiceId: "vs-dinner" });
      expect(pipelineDisagreement(outside, served, "phone")).toMatch(/code/);
    }
    expect(pipelineDisagreement(outside, refused({ code: "no_table" }), "phone")).toMatch(/code/);
  });

  const listed = (s: Partial<Slot>): Slot => ({
    start: start("01:00"),
    serviceDate: "2026-11-06",
    minute: 1020,
    venueServiceId: "vs-dinner",
    tables: [],
    available: true,
    ...s,
  });
  const asking = result({ outcome: "needs_override", code: "party_size" });

  it("accepts the phone listing over the party limit, and no other soft limit with it", () => {
    const over = { ...asking, softLimits: ["party_size" as const] };
    const paced = { ...asking, softLimits: ["party_size" as const, "pacing" as const] };
    const full = listed({ available: false, reason: "pacing" });
    expect(slotDisagreement(listed({}), over)).toBeNull();
    expect(slotDisagreement(full, paced)).toBeNull();
    expect(slotDisagreement(listed({}), paced)).toMatch(/slot/);
    expect(slotDisagreement(full, over)).toMatch(/slot/);
    expect(slotDisagreement(listed({ available: false, reason: "no_table" }), over)).toMatch(
      /slot/
    );
  });

  it("reports an online listing the pipeline refuses on party size", () => {
    const online = refused({ code: "party_size", softLimits: ["party_size"] });
    expect(slotDisagreement(listed({}), online)).toMatch(/slot/);
  });

  const traced = (reason?: TracedTime["reason"]): TracedTime => ({
    serviceId: "vs-dinner",
    serviceName: "Dinner",
    minute: 1020,
    time: "5:00 PM",
    startsAt: start("01:00").toISOString(),
    outcome: reason ? "removed" : "bookable",
    ...(reason ? { reason } : {}),
  });

  it("holds a trace refusal on party size to the pipeline's party_size", () => {
    const trace = traced({ code: "party_size", partySize: 3, maxPartySize: 2 });
    expect(traceDisagreement(trace, refused({ code: "party_size" }))).toBeNull();
    expect(traceDisagreement(trace, result({}))).toMatch(/trace/);
    expect(traceDisagreement(traced(), refused({ code: "party_size" }))).toMatch(/trace/);
  });

  it("accepts the booking window over no_suitable_table, but never a bookable answer", () => {
    const trace = traced({ code: "no_suitable_table", partySize: 5 });
    for (const code of ["too_soon", "too_far"] as const) {
      expect(traceDisagreement(trace, refused({ code }))).toBeNull();
      expect(traceDisagreement(traced(), refused({ code }))).toMatch(/trace/);
    }
    expect(traceDisagreement(trace, result({}))).toMatch(/trace/);
    expect(traceDisagreement(trace, refused({ code: "pacing" }))).toMatch(/trace/);
  });

  it("accepts blocked for a traced closure", () => {
    const trace = traced({ code: "closure", ruleId: "b", targetKind: "venue", from: 0, to: 2880 });
    expect(traceDisagreement(trace, refused({ code: "blocked" }))).toBeNull();
    const pausedTrace = traced({ code: "booking_paused", channel: "online" });
    expect(traceDisagreement(pausedTrace, refused({ code: "blocked" }))).toMatch(/trace/);
  });
});

describe("shadowJudge", () => {
  it("returns the legacy verdict and stays silent when the pipeline agrees", () => {
    const log = vi.fn();
    expect(shadowJudge(snapshot, online("01:00"), NOW, log)).toEqual({ kind: "ok" });
    expect(log).not.toHaveBeenCalled();
  });

  it("returns the legacy verdict and logs when the pipeline disagrees", () => {
    const log = vi.fn();
    const real = runPipeline(snapshot, online("01:00"), NOW);
    expect(real.outcome).toBe("available");
    const verdict = shadowJudge(snapshot, online("01:00"), NOW, log, () =>
      result({ outcome: "unavailable", code: "closed" })
    );
    expect(verdict).toEqual({ kind: "ok" });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toMatchObject({ legacy: { kind: "ok" } });
  });

  it("never throws when the pipeline throws; the old answer still returns", () => {
    const log = vi.fn();
    const verdict = shadowJudge(snapshot, online("01:00"), NOW, log, () => {
      throw new Error("boom");
    });
    expect(verdict).toEqual({ kind: "ok" });
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe("onCompared", () => {
  it("shadowJudge counts agreement, disagreement and a throw alike", () => {
    const counted = vi.fn();
    const quiet = vi.fn();
    shadowJudge(snapshot, online("01:00"), NOW, quiet, undefined, {}, counted);
    shadowJudge(
      snapshot,
      online("01:00"),
      NOW,
      quiet,
      () => result({ outcome: "unavailable", code: "closed" }),
      {},
      counted
    );
    shadowJudge(
      snapshot,
      online("01:00"),
      NOW,
      quiet,
      () => {
        throw new Error("boom");
      },
      {},
      counted
    );
    expect(counted).toHaveBeenCalledTimes(3);
    expect(quiet).toHaveBeenCalledTimes(2);
  });

  it("shadowListSlots counts once per seating", () => {
    const counted = vi.fn();
    const slots = shadowListSlots(
      snapshot,
      "2026-11-06",
      2,
      "online",
      NOW,
      vi.fn(),
      undefined,
      counted
    );
    expect(slots.length).toBeGreaterThan(0);
    expect(counted).toHaveBeenCalledTimes(slots.length);
  });

  it("shadowTraceDay counts once per time that has an instant", () => {
    const counted = vi.fn();
    const trace = shadowTraceDay(
      snapshot,
      "2026-11-06",
      { partySize: 2, now: NOW },
      vi.fn(),
      undefined,
      counted
    );
    expect(counted).toHaveBeenCalledTimes(trace.times.filter((t) => t.startsAt).length);
  });
});

describe("slotDisagreement / shadowListSlots", () => {
  it("returns listSlots unchanged and stays silent when the pipeline agrees", () => {
    const log = vi.fn();
    const slots = shadowListSlots(snapshot, "2026-11-06", 2, "online", NOW, log);
    expect(slots).toEqual(listSlots(snapshot, "2026-11-06", 2, "online", NOW));
    expect(slots.length).toBeGreaterThan(0);
    expect(log).not.toHaveBeenCalled();
  });

  it("logs each slot the pipeline disagrees on, and still returns the legacy slots", () => {
    const log = vi.fn();
    const slots = shadowListSlots(snapshot, "2026-11-06", 2, "online", NOW, log, () =>
      result({ outcome: "unavailable", code: "closed" })
    );
    expect(slots).toEqual(listSlots(snapshot, "2026-11-06", 2, "online", NOW));
    expect(log).toHaveBeenCalledTimes(slots.length);
    expect(log.mock.calls[0]?.[0]).toMatchObject({ reason: expect.stringMatching(/slot/) });
  });

  it("maps legacy no_table and pacing reasons to pipeline codes", () => {
    const slot = (s: Partial<Slot>): Slot => ({
      start: start("01:00"),
      serviceDate: "2026-11-06",
      minute: 1020,
      venueServiceId: "vs-dinner",
      tables: [],
      available: false,
      ...s,
    });
    expect(
      slotDisagreement(
        slot({ reason: "no_table" }),
        result({ outcome: "unavailable", code: "no_table" })
      )
    ).toBeNull();
    expect(
      slotDisagreement(
        slot({ reason: "pacing" }),
        result({ outcome: "unavailable", code: "pacing", softLimits: ["pacing"] })
      )
    ).toBeNull();
    expect(slotDisagreement(slot({ reason: "pacing" }), result({ outcome: "available" }))).toMatch(
      /slot/
    );
    expect(slotDisagreement(slot({ available: true }), result({}))).toBeNull();
  });

  it("never throws when the pipeline throws", () => {
    const log = vi.fn();
    const slots = shadowListSlots(snapshot, "2026-11-06", 2, "online", NOW, log, () => {
      throw new Error("boom");
    });
    expect(slots.length).toBeGreaterThan(0);
    expect(log.mock.calls[0]?.[0].reason).toMatch(/threw/);
  });
});

describe("traceDisagreement / shadowTraceDay", () => {
  const timed = (t: Partial<TracedTime>): TracedTime => ({
    serviceId: "vs-dinner",
    serviceName: "Dinner",
    minute: 1020,
    time: "5:00 PM",
    startsAt: start("01:00").toISOString(),
    outcome: "bookable",
    ...t,
  });

  it("agrees on bookable and on mapped removal reasons", () => {
    expect(traceDisagreement(timed({}), result({}))).toBeNull();
    expect(
      traceDisagreement(
        timed({ outcome: "removed", reason: { code: "no_free_table", suitableTables: 1 } }),
        result({ outcome: "unavailable", code: "no_table" })
      )
    ).toBeNull();
    expect(
      traceDisagreement(
        timed({ outcome: "removed", reason: { code: "before_earliest", earliest: "x" } }),
        result({ outcome: "unavailable", code: "too_soon" })
      )
    ).toBeNull();
  });

  it("reports a trace that disagrees with the pipeline", () => {
    expect(
      traceDisagreement(timed({}), result({ outcome: "unavailable", code: "closed" }))
    ).toMatch(/trace/);
    expect(
      traceDisagreement(
        timed({
          outcome: "removed",
          reason: {
            code: "pacing",
            scope: "venue",
            limit: 1,
            windowMinutes: 15,
            covers: 1,
            partySize: 2,
          },
        }),
        result({ outcome: "available" })
      )
    ).toMatch(/trace/);
  });

  it("returns traceDay unchanged and stays silent when the pipeline agrees", () => {
    const log = vi.fn();
    const opts = { partySize: 2, now: NOW };
    const trace = shadowTraceDay(snapshot, "2026-11-06", opts, log);
    expect(trace).toEqual(traceDay(snapshot, "2026-11-06", opts));
    expect(trace.times.length).toBeGreaterThan(0);
    expect(log).not.toHaveBeenCalled();
  });

  it("logs each disagreement and never throws on the pipeline's account", () => {
    const log = vi.fn();
    const opts = { partySize: 2, now: NOW };
    const trace = shadowTraceDay(snapshot, "2026-11-06", opts, log, () => {
      throw new Error("boom");
    });
    expect(trace).toEqual(traceDay(snapshot, "2026-11-06", opts));
    expect(log).toHaveBeenCalledTimes(trace.times.length);
    expect(log.mock.calls[0]?.[0].reason).toMatch(/threw/);
  });
});
