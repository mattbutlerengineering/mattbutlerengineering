import type { AvailabilityConfig, DateRule, ScheduleService } from "@mbe/types";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addDays } from "../civil-date.js";
import { localDateTimeOf, serviceDayInstant } from "../instant.js";
import { validateConfig } from "../validate-config.js";
import { resolveDay } from "../resolve-day.js";
import {
  containing,
  owningServiceDate,
  seatingMinutes,
  type BookingChannel,
  type BookingRequest,
  type BookingSnapshot,
} from "../slots.js";
import type { TraceWindow } from "../trace-day.js";
import { runPipeline, type PipelineFacts, type PipelineResult } from "./run-pipeline.js";
import {
  shadowJudge,
  shadowListSlots,
  shadowTraceDay,
  type ShadowMismatch,
  type SlotShadowMismatch,
  type TraceShadowMismatch,
} from "./shadow.js";

/**
 * Differential properties (#11668): the three shadow comparisons of ADR-037 over
 * generated days with bookings, holds, blocks, closures and pacing limits. Every
 * run is seeded, so a failure replays exactly.
 */

const SEED = 11668;
const NOW = new Date("2026-01-01T00:00:00Z");
const MS_PER_MINUTE = 60_000;
const DATES = ["2026-11-06", "2026-11-01", "2027-03-14", "2027-06-15"] as const;
const ZONES = ["UTC", "America/Los_Angeles", "Australia/Lord_Howe"] as const;
const TABLE_IDS = ["t-1", "t-2"] as const;

const quarters = (min: number, max: number) => fc.integer({ min, max }).map((q) => q * 15);
const channelArb = fc.constantFrom<BookingChannel>("online", "phone");
const channelsArb = fc.oneof(
  { weight: 4, arbitrary: fc.constant<BookingChannel[]>(["online", "phone"]) },
  { weight: 1, arbitrary: fc.subarray<BookingChannel>(["online", "phone"]) }
);

/** One or two services that do not overlap; the second may run past midnight. */
const servicesArb = fc
  .array(
    fc.record({
      gap: quarters(0, 8),
      length: quarters(4, 24),
      lastSeatingBeforeClose: quarters(0, 4),
      interval: fc.constantFrom(15, 30, 60),
      bookingTypes: channelsArb,
      pacing: fc.option(
        fc.record({
          covers: fc.integer({ min: 2, max: 8 }),
          windowMinutes: fc.constantFrom(15, 60),
        }),
        { nil: undefined, freq: 2 }
      ),
    }),
    { minLength: 1, maxLength: 2 }
  )
  .chain((specs) =>
    quarters(40, 76).map((firstOpening) =>
      specs.reduce<ScheduleService[]>((done, spec, i) => {
        const opensAt = (done.at(-1)?.closesAt ?? firstOpening) + spec.gap;
        if (opensAt > 1439) return done;
        const closesAt = opensAt + spec.length;
        return [
          ...done,
          {
            id: `ss-${i}`,
            scheduleId: "regular",
            venueServiceId: `vs-${i}`,
            opensAt,
            lastSeatingAt: Math.max(opensAt, closesAt - spec.lastSeatingBeforeClose),
            closesAt,
            seating: { version: 1, interval: spec.interval },
            bookingTypes: spec.bookingTypes,
            weekdays: [],
            dayHours: { version: 1, sets: [] },
            ...(spec.pacing ? { pacing: spec.pacing } : {}),
          },
        ];
      }, [])
    )
  );

const windowArb = fc
  .record({ from: quarters(0, 120), span: quarters(1, 32) })
  .map(({ from, span }) => ({ from, to: from + span }));

/** Closures (venue, service, channel and table blocks) and Tonight changes. */
const ruleArb = fc.oneof(
  fc
    .record({
      targetKind: fc.constantFrom("venue", "service", "booking", "tables"),
      service: fc.integer({ min: 0, max: 1 }),
      channel: channelArb,
      tableIds: fc.subarray([...TABLE_IDS], { minLength: 1 }),
      window: fc.option(windowArb, { nil: undefined, freq: 4 }),
    })
    .map((r) => ({
      kind: "closure",
      targetKind: r.targetKind,
      ...(r.targetKind === "service" ? { venueServiceId: `vs-${r.service}` } : {}),
      ...(r.targetKind === "booking" ? { bookingTypes: [r.channel] } : {}),
      ...(r.targetKind === "tables" ? { tableIds: r.tableIds } : {}),
      ...(r.window ? { window: { version: 1, ...r.window } } : {}),
    })),
  fc
    .record({
      targetKind: fc.constantFrom("venue", "service", "booking"),
      service: fc.integer({ min: 0, max: 1 }),
      channel: channelArb,
      change: fc.oneof(
        fc.record({ closeAt: quarters(40, 120) }),
        windowArb.map((stop) => ({ stop })),
        fc.record({ pacing: fc.record({ covers: fc.integer({ min: 1, max: 8 }) }) })
      ),
    })
    .map((r) => ({
      kind: "tonight",
      targetKind: r.targetKind,
      ...(r.targetKind === "service" ? { venueServiceId: `vs-${r.service}` } : {}),
      ...(r.targetKind === "booking" ? { bookingTypes: [r.channel] } : {}),
      payload: { version: 1, ...r.change },
    }))
);

/** A booking placed relative to a service's opening, so it often collides with a seating. */
const bookingArb = fc.record({
  tableId: fc.constantFrom(...TABLE_IDS),
  service: fc.integer({ min: 0, max: 1 }),
  offset: quarters(-6, 20),
  length: quarters(2, 12),
  partySize: fc.integer({ min: 1, max: 4 }),
  /** Holds only: minutes from `NOW` to expiry; negative is already expired. */
  expiresIn: fc.constantFrom(-10, 10),
});

const settingsArb = fc.record(
  {
    maxPartySize: fc.integer({ min: 1, max: 6 }),
    pacingRules: fc
      .record(
        {
          maxCoversPerSlot: fc.integer({ min: 2, max: 10 }),
          timeWindowMinutes: fc.constantFrom(15, 30, 60),
        },
        { requiredKeys: ["maxCoversPerSlot"] }
      )
      .map((rule) => [rule]),
    slotIntervalMinutes: fc.constantFrom(15, 30),
  },
  { requiredKeys: [] }
);

const scenarioArb = fc
  .record({
    date: fc.constantFrom(...DATES),
    timezone: fc.constantFrom(...ZONES),
    services: servicesArb,
    rules: fc.array(ruleArb, { maxLength: 3 }),
    reservations: fc.array(bookingArb, { maxLength: 6 }),
    holds: fc.array(bookingArb, { maxLength: 3 }),
    secondTableActive: fc.boolean(),
    settings: fc.option(settingsArb, { nil: null, freq: 5 }),
  })
  .map((s) => {
    const config: AvailabilityConfig = {
      schedules: [{ id: "regular", name: "Regular", kind: "regular", isRegular: true }],
      venueServices: s.services.map((service, i) => ({
        id: service.venueServiceId,
        name: `S${i}`,
        position: i,
      })),
      scheduleServices: s.services,
      assignments: [
        { id: "as", scheduleId: "regular", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
      ],
      dateRules: s.rules.map(
        (rule, i) => ({ ...rule, id: `dr-${i}`, startsOn: s.date }) as DateRule
      ),
    };
    const booked = (specs: typeof s.reservations) =>
      specs.flatMap((b, i) => {
        const opensAt = s.services[b.service % s.services.length]?.opensAt ?? 0;
        const startTime = serviceDayInstant(s.date, opensAt + b.offset, s.timezone);
        if (!startTime) return [];
        const endTime = new Date(startTime.getTime() + b.length * MS_PER_MINUTE);
        return [{ id: `b-${i}`, tableId: b.tableId, startTime, endTime, partySize: b.partySize }];
      });
    const snapshot: BookingSnapshot = {
      timezone: s.timezone,
      config,
      tables: TABLE_IDS.map((id, i) => ({
        id,
        name: id,
        capacity: 4 + i * 2,
        minCovers: 1 + i,
        maxCovers: 4 + i * 2,
        isActive: i === 0 || s.secondTableActive,
        priority: i + 1,
      })),
      reservations: booked(s.reservations),
      holds: s.holds.flatMap((hold) =>
        booked([hold]).map((b) => ({
          ...b,
          expiresAt: new Date(NOW.getTime() + hold.expiresIn * MS_PER_MINUTE),
        }))
      ),
      settings: s.settings,
    };
    return { date: s.date, snapshot };
  })
  // The engine's contract is over configurations the store accepts.
  .filter(({ snapshot }) => validateConfig(snapshot.config).length === 0);

type Scenario = { date: string; snapshot: BookingSnapshot };

// Seven covers fits no table, so `no_suitable_table` is reached too.
const partySizeArb = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: 1, max: 4 }) },
  { weight: 2, arbitrary: fc.integer({ min: 5, max: 7 }) }
);

/** The guest booking window, in minutes from the service day's midnight. */
const traceWindowArb = fc.option(
  fc.record({ earliest: quarters(-8, 128), latestDay: fc.constantFrom(null, -1, 0, 1) }),
  { nil: undefined }
);

type WindowSpec = { earliest: number; latestDay: number | null };

function windowOf(spec: WindowSpec | undefined, { date, snapshot }: Scenario) {
  if (!spec) return undefined;
  const midnight = serviceDayInstant(date, 720, snapshot.timezone);
  if (!midnight) return undefined;
  return {
    earliest: new Date(midnight.getTime() + (spec.earliest - 720) * MS_PER_MINUTE),
    latestLocalDate: spec.latestDay === null ? null : addDays(date, spec.latestDay),
  } satisfies TraceWindow;
}

/** One question for `judge`, placed relative to a service's opening. */
const probeArb = fc.record({
  service: fc.integer({ min: 0, max: 1 }),
  offset: quarters(-4, 28),
  nudge: fc.oneof(
    { weight: 6, arbitrary: fc.constant(0) },
    { weight: 1, arbitrary: fc.constantFrom(1, 5 * MS_PER_MINUTE) }
  ),
  partySize: partySizeArb,
  channel: channelArb,
  tableId: fc.option(fc.constantFrom("t-1", "t-2", "t-unknown"), { nil: undefined, freq: 3 }),
  length: fc.option(quarters(1, 12), { nil: undefined, freq: 4 }),
  reason: fc.option(fc.constantFrom("  ", "Regular"), { nil: undefined }),
  movingFrom: fc.option(quarters(0, 20), { nil: undefined, freq: 4 }),
});

type Probe = typeof probeArb extends fc.Arbitrary<infer T> ? T : never;

function requestOf(probe: Probe, { date, snapshot }: Scenario): BookingRequest | null {
  const services = snapshot.config.scheduleServices;
  const opensAt = services[probe.service % services.length]?.opensAt ?? 0;
  const at = (offset: number) => serviceDayInstant(date, opensAt + offset, snapshot.timezone);
  const base = at(probe.offset);
  if (!base) return null;
  const start = new Date(base.getTime() + probe.nudge);
  const movingFrom = probe.movingFrom === undefined ? null : at(probe.movingFrom);
  return {
    start,
    partySize: probe.partySize,
    channel: probe.channel,
    ...(probe.tableId === undefined ? {} : { tableId: probe.tableId }),
    ...(probe.length === undefined
      ? {}
      : { end: new Date(start.getTime() + probe.length * MS_PER_MINUTE) }),
    ...(probe.reason === undefined ? {} : { override: { reason: probe.reason } }),
    ...(movingFrom ? { movingFrom } : {}),
  };
}

// ── Known disagreements ────────────────────────────────────────────────────────────────────────

/**
 * Each gap is matched as narrowly as it can be told apart, so any other
 * disagreement still fails. The minimal counterexamples are in
 * `shadow.known-gaps.test.ts` and are recorded on #10476.
 */
type Gap =
  | "blocked_code"
  | "grid_before_blocks"
  | "no_service_day_shut"
  | "late_soft_then_other"
  | "party_limit_in_day_view"
  | "tables_before_window";

/** Whether a guest's start is none of the instants the resolved service offers. */
function isOffGrid(pipeline: PipelineResult, start: Date, snapshot: BookingSnapshot): boolean {
  const { serviceDate, minute, venueServiceId } = pipeline;
  const service = resolveDay(snapshot, serviceDate)
    .services.filter((s) => s.venueServiceId === venueServiceId)
    .find(containing(minute));
  if (!service) return false;
  const offered = serviceDayInstant(serviceDate, minute, snapshot.timezone);
  return !seatingMinutes(service).includes(minute) || offered?.getTime() !== start.getTime();
}

function judgeGap(
  { legacy, pipeline }: ShadowMismatch,
  request: BookingRequest,
  snapshot: BookingSnapshot
): Gap | null {
  if (legacy.kind !== "hard" || !pipeline?.code) return null;
  const { code, stoppedAt, softLimits, venueServiceId } = pipeline;
  const shut = legacy.reason === "closed" || legacy.reason === "booking_closed";
  if (shut && code === "blocked") {
    const bookingBlock = pipeline.steps[5]?.facts.targetKind === "booking";
    return bookingBlock === (legacy.reason === "booking_closed") ? "blocked_code" : null;
  }
  if (shut && code === "outside_service" && stoppedAt === 5) {
    // Off the grid for a guest, or the service is gone from the resolved day.
    const gridFirst =
      venueServiceId === undefined ||
      (request.channel === "online" && isOffGrid(pipeline, request.start, snapshot));
    return gridFirst ? "grid_before_blocks" : null;
  }
  if (legacy.reason !== "outside_service") return null;
  if (code === "booking_off" || code === "closed") {
    return owningServiceDate(snapshot, request.start) === undefined ? "no_service_day_shut" : null;
  }
  const lateGuest = request.channel === "online" && softLimits.includes("after_last_seating");
  return lateGuest && (code === "no_table" || code === "party_size")
    ? "late_soft_then_other"
    : null;
}

/** The legacy day views never apply `maxPartySize` themselves; the pipeline does. */
function ignoresPartyLimit(
  legacyLimits: readonly string[] | null,
  pipeline: PipelineResult,
  partySize: number,
  channel: BookingChannel,
  snapshot: BookingSnapshot
): boolean {
  const max = snapshot.settings?.maxPartySize;
  if (legacyLimits === null || max === undefined || partySize <= max) return false;
  const others = pipeline.softLimits.filter((limit) => limit !== "party_size");
  return (
    pipeline.code === "party_size" &&
    pipeline.outcome === (channel === "phone" ? "needs_override" : "unavailable") &&
    others.join() === legacyLimits.join()
  );
}

function listGap(
  { slot, pipeline }: SlotShadowMismatch,
  partySize: number,
  channel: BookingChannel,
  snapshot: BookingSnapshot
): Gap | null {
  // Online listings are empty over the limit, so only the phone listing can get here.
  if (channel !== "phone" || !pipeline) return null;
  const limits = slot.available ? [] : slot.reason === "pacing" ? ["pacing"] : null;
  return ignoresPartyLimit(limits, pipeline, partySize, channel, snapshot)
    ? "party_limit_in_day_view"
    : null;
}

function traceGap(
  { time, pipeline }: TraceShadowMismatch,
  partySize: number,
  channel: BookingChannel,
  snapshot: BookingSnapshot
): Gap | null {
  if (!pipeline) return null;
  const reason = time.reason;
  if (reason?.code === "closure" && pipeline.code === "blocked") {
    return pipeline.steps[5]?.facts.ruleId === reason.ruleId ? "blocked_code" : null;
  }
  if (reason?.code === "no_suitable_table" && pipeline.stoppedAt === 2) {
    return pipeline.code === "too_soon" || pipeline.code === "too_far"
      ? "tables_before_window"
      : null;
  }
  const limits = reason === undefined ? [] : reason.code === "pacing" ? ["pacing"] : null;
  return ignoresPartyLimit(limits, pipeline, partySize, channel, snapshot)
    ? "party_limit_in_day_view"
    : null;
}

// ── The properties ─────────────────────────────────────────────────────────────────────────────

/** `runPipeline`, noting every code it returns. */
function recordingRun(codes: Set<string>) {
  return (...args: Parameters<typeof runPipeline>) => {
    const result = runPipeline(...args);
    if (result.code) codes.add(result.code);
    return result;
  };
}

/** The window facts a caller sends: `judge` is only asked once the window admits the start. */
function admittedFacts(
  window: TraceWindow | undefined,
  start: Date,
  { snapshot }: Scenario
): PipelineFacts {
  if (!window || start < window.earliest) return {};
  const { latestLocalDate } = window;
  const date = localDateTimeOf(start, snapshot.timezone).date;
  return latestLocalDate !== null && date > latestLocalDate ? {} : { window };
}

describe("pipeline agrees with the legacy answers (differential property)", () => {
  it("shadowJudge reports no unknown mismatch", () => {
    const codes = new Set<string>();
    const gaps = new Set<Gap>();
    fc.assert(
      fc.property(
        scenarioArb,
        fc.array(probeArb, { minLength: 20, maxLength: 20 }),
        traceWindowArb,
        (scenario, probes, windowSpec) => {
          const window = windowOf(windowSpec, scenario);
          // Collected and asserted afterwards: the shadow catches anything its logger throws.
          const unknown: string[] = [];
          for (const probe of probes) {
            const request = requestOf(probe, scenario);
            if (!request) continue;
            shadowJudge(
              scenario.snapshot,
              request,
              NOW,
              (mismatch) => {
                const gap = judgeGap(mismatch, request, scenario.snapshot);
                if (gap) gaps.add(gap);
                else unknown.push(`${mismatch.reason} ${JSON.stringify(request)}`);
              },
              recordingRun(codes),
              admittedFacts(window, request.start, scenario)
            );
          }
          expect(unknown).toEqual([]);
        }
      ),
      { numRuns: 2000, seed: SEED }
    );
    expect([...codes]).toEqual(expect.arrayContaining(["no_table", "pacing"]));
    // A gap the generator no longer reaches is a stale exemption.
    expect([...gaps].sort()).toEqual([
      "blocked_code",
      "grid_before_blocks",
      "late_soft_then_other",
      "no_service_day_shut",
    ]);
  }, 60_000);

  it("shadowListSlots reports no unknown mismatch", () => {
    const codes = new Set<string>();
    const gaps = new Set<Gap>();
    fc.assert(
      fc.property(scenarioArb, partySizeArb, channelArb, (scenario, partySize, channel) => {
        const unknown: string[] = [];
        shadowListSlots(
          scenario.snapshot,
          scenario.date,
          partySize,
          channel,
          NOW,
          (mismatch) => {
            const gap = listGap(mismatch, partySize, channel, scenario.snapshot);
            if (gap) gaps.add(gap);
            else unknown.push(`${channel} ${mismatch.slot.minute} ${mismatch.reason}`);
          },
          recordingRun(codes)
        );
        expect(unknown).toEqual([]);
      }),
      { numRuns: 2000, seed: SEED }
    );
    expect([...codes]).toEqual(expect.arrayContaining(["no_table", "pacing"]));
    expect([...gaps]).toEqual(["party_limit_in_day_view"]);
  }, 60_000);

  it("shadowTraceDay reports no unknown mismatch", () => {
    const codes = new Set<string>();
    const gaps = new Set<Gap>();
    fc.assert(
      fc.property(
        scenarioArb,
        partySizeArb,
        channelArb,
        traceWindowArb,
        (scenario, partySize, channel, windowSpec) => {
          // The window is the guest's; the phone channel skips it (ADR-038).
          const window = channel === "online" ? windowOf(windowSpec, scenario) : undefined;
          const unknown: string[] = [];
          shadowTraceDay(
            scenario.snapshot,
            scenario.date,
            { partySize, now: NOW, channel, window },
            (mismatch) => {
              const gap = traceGap(mismatch, partySize, channel, scenario.snapshot);
              if (gap) gaps.add(gap);
              else unknown.push(`${channel} ${mismatch.time.minute} ${mismatch.reason}`);
            },
            recordingRun(codes)
          );
          expect(unknown).toEqual([]);
        }
      ),
      { numRuns: 2000, seed: SEED }
    );
    expect([...codes]).toEqual(expect.arrayContaining(["no_table", "pacing"]));
    expect([...gaps].sort()).toEqual([
      "blocked_code",
      "party_limit_in_day_view",
      "tables_before_window",
    ]);
  }, 60_000);
});
