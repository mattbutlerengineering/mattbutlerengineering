import { describe, expect, it } from "vitest";
import {
  AvailabilityChangeDetailSchema,
  AvailabilityChangesPageSchema,
  AvailabilityCheckBodySchema,
  AvailabilityCheckResultSchema,
  AvailabilityConfigV2ChangesSchema,
  AvailabilityConfigProblemSchema,
  AvailabilityDaySummarySchema,
  CONFLICT_CHANGES_MAX,
  ClosureImpactV2BodySchema,
  ClosureImpactSchema,
  CreateClosureV2BodySchema,
  DaySummaryServiceSchema,
  PreviewAvailabilityV2BodySchema,
  PreviewResultSchema,
  PutAvailabilityConfigV2BodySchema,
  ReopenClosureV2BodySchema,
  ReopenResultSchema,
  SetTonightBodySchema,
} from "./availability-config-api.js";

const CLOSED_EXCEPTION = {
  id: "de-xmas",
  kind: "closed" as const,
  startsOn: "2026-12-25",
  endsOn: "2026-12-25",
};

describe("CreateClosureV2BodySchema", () => {
  const target = { kind: "exception" as const, exception: CLOSED_EXCEPTION };
  const parse = (decisions: unknown) =>
    CreateClosureV2BodySchema.safeParse({ expectedVersion: 0, target, decisions });

  it("defaults to no decisions and requires the version", () => {
    expect(CreateClosureV2BodySchema.parse({ expectedVersion: 0, target }).decisions).toEqual([]);
    expect(CreateClosureV2BodySchema.safeParse({ target }).success).toBe(false);
  });

  it("accepts the four actions and nothing else", () => {
    for (const action of ["cancel", "move", "keep_notify", "keep_silent"]) {
      expect(parse([{ groupKey: "2026-12-25:closed", action }]).success).toBe(true);
    }
    expect(parse([{ groupKey: "2026-12-25:closed", action: "delete" }]).success).toBe(false);
  });
});

describe("ClosureImpactV2BodySchema", () => {
  it("parses a draft exception target", () => {
    const target = { kind: "exception" as const, exception: CLOSED_EXCEPTION };
    expect(ClosureImpactV2BodySchema.parse({ target }).target).toMatchObject(target);
  });

  it("requires a valid target", () => {
    expect(ClosureImpactV2BodySchema.safeParse({}).success).toBe(false);
    expect(
      ClosureImpactV2BodySchema.safeParse({
        target: { kind: "exception", exception: { ...CLOSED_EXCEPTION, startsOn: "bad" } },
      }).success
    ).toBe(false);
  });
});

describe("PutAvailabilityConfigV2BodySchema", () => {
  it("defaults upsert and remove to empty objects", () => {
    const parsed = PutAvailabilityConfigV2BodySchema.parse({ expectedVersion: 2, changes: {} });
    expect(parsed.changes.upsert).toEqual({});
    expect(parsed.changes.remove).toEqual({});
  });

  it("parses canonical AvailabilityConfigV2ChangesSchema", () => {
    expect(
      AvailabilityConfigV2ChangesSchema.parse({
        remove: { dateExceptions: ["de-1"], availabilityBlocks: ["ab-1"] },
      }).remove
    ).toEqual({ dateExceptions: ["de-1"], availabilityBlocks: ["ab-1"] });
  });
});

describe("PreviewAvailabilityV2BodySchema", () => {
  it("applies defaults for optional preview fields", () => {
    const parsed = PreviewAvailabilityV2BodySchema.parse({
      draft: { changes: {} },
      scope: ["2026-12-25"],
      focusDate: "2026-12-25",
    });
    expect(parsed.strandedOffset).toBe(0);
    expect(parsed.compareWith).toBe("saved");
    expect(parsed.partySize).toBe(2);
  });
});

describe("ReopenClosureV2BodySchema", () => {
  it("accepts optional seen target and date", () => {
    expect(ReopenClosureV2BodySchema.parse({ tellCancelledGuests: true })).toEqual({
      tellCancelledGuests: true,
    });
    expect(
      ReopenClosureV2BodySchema.parse({
        tellCancelledGuests: false,
        date: "2026-12-25",
        seen: { kind: "exception", exception: CLOSED_EXCEPTION },
      }).date
    ).toBe("2026-12-25");
  });
});

describe("AvailabilityConfigProblemSchema", () => {
  it("supports V2 conflict metadata and bounds conflict changes", () => {
    expect(CONFLICT_CHANGES_MAX).toBe(10);
    const parsed = AvailabilityConfigProblemSchema.parse({
      type: "about:blank",
      title: "Unprocessable Entity",
      status: 422,
      detail: "Conflicting exception",
      code: "invalid-config",
      issues: [
        {
          path: "dateExceptions.0",
          code: "exception_conflict",
          message: "Overlaps existing exception",
          conflictWithId: "de-existing",
          firstConflictDate: "2026-12-25",
        },
      ],
    });
    expect(parsed.issues?.[0]?.conflictWithId).toBe("de-existing");
  });
});

describe("Shared wire schemas", () => {
  it("parses DaySummaryServiceSchema and AvailabilityDaySummarySchema", () => {
    const svc = DaySummaryServiceSchema.parse({
      venueServiceId: "vs-1",
      name: "Dinner",
      opensAt: 1020,
      lastSeatingAt: 1260,
      closesAt: 1380,
    });
    expect(
      AvailabilityDaySummarySchema.parse({
        serviceDate: "2026-12-25",
        label: "Closed",
        scheduleId: null,
        serviceCount: 0,
        closures: [{ ruleId: "de-1", targetKind: "venue", from: 0, to: 2880 }],
        bookingOpen: { online: false, phone: false, waitlist: false },
        services: [svc],
      }).closures[0]?.targetKind
    ).toBe("venue");
  });

  it("parses AvailabilityChangesPageSchema, ReopenResultSchema, PreviewResultSchema, ClosureImpactSchema, check & tonight schemas", () => {
    expect(
      AvailabilityChangeDetailSchema.parse({ code: "closure_saved", startsOn: "2026-12-25" }).code
    ).toBe("closure_saved");
    expect(AvailabilityChangesPageSchema.parse({ total: 0, offset: 0, items: [] }).items).toEqual(
      []
    );
    expect(ReopenResultSchema.parse({ version: 3, changeId: "ch-1" }).version).toBe(3);
    expect(
      PreviewResultSchema.parse({
        version: 1,
        days: [],
        focusDay: {
          serviceDate: "2026-12-25",
          label: "Closed",
          scheduleId: null,
          serviceCount: 0,
          closures: [],
          bookingOpen: { online: false, phone: false, waitlist: false },
        },
        stranded: { total: 0, offset: 0, items: [] },
      }).version
    ).toBe(1);
    expect(
      ClosureImpactSchema.parse({ reservations: 0, covers: 0, depositsHeld: 0, groups: [] }).covers
    ).toBe(0);
    expect(
      AvailabilityCheckBodySchema.parse({
        start: "2026-12-25T19:00:00Z",
        partySize: 2,
        channel: "phone",
      }).channel
    ).toBe("phone");
    expect(AvailabilityCheckResultSchema.parse({ kind: "ok" }).kind).toBe("ok");
    expect(
      SetTonightBodySchema.parse({
        expectedVersion: 1,
        ruleId: "tonight-1",
        change: { type: "pacing", covers: 20 },
      }).ruleId
    ).toBe("tonight-1");
  });
});
