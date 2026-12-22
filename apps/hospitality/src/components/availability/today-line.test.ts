import { describe, expect, it } from "vitest";
import type { AvailabilityBlock, AvailabilityDaySummary, DateException } from "@mbe/types";
import { todayLine, type TodayLineInput } from "./today-line.js";

const DATE = "2026-11-08";
const NOW = new Date("2026-11-08T20:00:00Z");
const WHOLE = { from: 0, to: 2880 };
const TO_CLOSE = 2880;

const LUNCH = {
  venueServiceId: "vs-l",
  name: "Lunch",
  opensAt: 690,
  lastSeatingAt: 870,
  closesAt: 900,
};
const DINNER = {
  venueServiceId: "vs-d",
  name: "Dinner",
  opensAt: 1020,
  lastSeatingAt: 1260,
  closesAt: 1320,
};

function summary(over: Partial<AvailabilityDaySummary> = {}): AvailabilityDaySummary {
  return {
    serviceDate: DATE,
    label: "Regular week",
    scheduleId: "s1",
    serviceCount: 2,
    closures: [],
    bookingOpen: { online: true, phone: true, waitlist: true },
    services: [LUNCH, DINNER],
    ...over,
  };
}

function bandToBlock(band: AvailabilityDaySummary["closures"][number]): AvailabilityBlock {
  const base = {
    id: band.ruleId,
    startsOn: DATE,
    endsOn: DATE,
    repeatWeekdays: [],
    excludedDates: [],
    window: { version: 1 as const, from: band.from, to: band.to },
    source: "manual" as const,
  };
  if (band.targetKind === "service" && band.venueServiceId) {
    return { ...base, targetKind: "service", venueServiceId: band.venueServiceId };
  }
  if (band.targetKind === "booking") {
    return { ...base, targetKind: "channel", channels: band.bookingTypes ?? ["online"] };
  }
  if (band.targetKind === "tables" && band.sectionId) {
    return { ...base, targetKind: "section", sectionId: band.sectionId };
  }
  return { ...base, targetKind: "venue" };
}

function build(
  over: Partial<Omit<TodayLineInput, "config">> & {
    readonly blocks?: readonly AvailabilityBlock[];
    readonly exceptions?: readonly DateException[];
  } = {},
  exact = false
) {
  const { blocks = [], exceptions = [], ...rest } = over;
  const input = {
    serviceDate: DATE,
    summary: summary(),
    now: NOW,
    serviceNames: new Map([
      ["vs-l", "Lunch"],
      ["vs-d", "Dinner"],
    ]),
    sectionNames: new Map([["sec-1", "Patio"]]),
    bannerShowsOnline: false,
    ...rest,
  };
  const known = new Set([...blocks.map((b) => b.id), ...exceptions.map((e) => e.id)]);
  const bandBlocks = exact
    ? []
    : input.summary.closures.filter((band) => !known.has(band.ruleId)).map(bandToBlock);
  return todayLine({
    ...input,
    config: {
      availabilityBlocks: [...blocks, ...bandBlocks],
      dateExceptions: [...exceptions],
    },
  });
}

function tonightPacing(
  id: string,
  covers: number,
  expiresAt = "2026-11-09T11:00:00.000Z"
): DateException {
  return {
    id,
    kind: "different_hours",
    startsOn: DATE,
    endsOn: DATE,
    source: "tonight",
    pacingCap: covers,
    expiresAt,
  };
}

function tonightBlock(
  id: string,
  extra: Partial<Extract<AvailabilityBlock, { targetKind: "venue" }>> = {}
): AvailabilityBlock {
  return {
    id,
    targetKind: "venue",
    startsOn: DATE,
    endsOn: DATE,
    repeatWeekdays: [],
    excludedDates: [],
    source: "tonight",
    expiresAt: "2026-11-09T11:00:00.000Z",
    ...extra,
  };
}

describe("todayLine hours", () => {
  it("lists the open services in opening order", () => {
    const model = build({ summary: summary({ services: [DINNER, LUNCH] }) });
    expect(model.closed).toBe(false);
    expect(model.hours).toEqual([
      { name: "Lunch", opensAt: 690, closesAt: 900 },
      { name: "Dinner", opensAt: 1020, closesAt: 1320 },
    ]);
    expect(model.items).toEqual([]);
  });

  it("leaves out a service a whole-day closure covers and names it as an item", () => {
    const model = build({
      summary: summary({
        closures: [{ ruleId: "c1", targetKind: "service", venueServiceId: "vs-l", ...WHOLE }],
      }),
    });
    expect(model.hours.map((h) => h.name)).toEqual(["Dinner"]);
    expect(model.items).toEqual([{ kind: "serviceClosed", name: "Lunch" }]);
  });

  it("reads a day with no open service as closed, without closure items", () => {
    const model = build({
      summary: summary({
        label: "Closed",
        services: [],
        serviceCount: 0,
        closures: [
          { ruleId: "c1", targetKind: "venue", ...WHOLE },
          { ruleId: "c2", targetKind: "booking", bookingTypes: ["online"], ...WHOLE },
        ],
      }),
    });
    expect(model.closed).toBe(true);
    expect(model.hours).toEqual([]);
    expect(model.items).toEqual([]);
  });

  it("still shows night-of changes on a closed day", () => {
    const model = build({
      summary: summary({ label: "Closed", services: [], serviceCount: 0 }),
      exceptions: [tonightPacing("t1", 8)],
    });
    expect(model.items).toEqual([
      { kind: "tonight", change: { ruleId: "t1", kind: "pacing", covers: 8 } },
    ]);
  });
});

describe("todayLine closures", () => {
  it("a section closed all day is named by its section", () => {
    const model = build({
      summary: summary({
        closures: [{ ruleId: "c1", targetKind: "tables", sectionId: "sec-1", ...WHOLE }],
      }),
    });
    expect(model.items).toEqual([{ kind: "serviceClosed", name: "Patio" }]);
  });

  it("the venue closing from a time reads as closing early with no name", () => {
    const model = build({
      summary: summary({
        closures: [{ ruleId: "c1", targetKind: "venue", from: 1290, to: TO_CLOSE }],
      }),
    });
    expect(model.closed).toBe(false);
    expect(model.items).toEqual([{ kind: "closingEarly", at: 1290, name: null }]);
  });

  it("does not read a night-of block's own closure band as a closure", () => {
    const model = build({
      summary: summary({
        closures: [
          { ruleId: "t1", targetKind: "venue", from: 1170, to: 1200 },
          { ruleId: "t2", targetKind: "booking", bookingTypes: ["online"], ...WHOLE },
        ],
      }),
      blocks: [
        tonightBlock("t1", { window: { version: 1, from: 1170, to: 1200 } }),
        {
          id: "t2",
          targetKind: "channel",
          channels: ["online"],
          startsOn: DATE,
          endsOn: DATE,
          repeatWeekdays: [],
          excludedDates: [],
          window: { version: 1, ...WHOLE },
          source: "tonight",
          expiresAt: "2026-11-09T11:00:00.000Z",
        },
      ],
    });
    expect(model.items.map((i) => i.kind)).toEqual(["tonight", "tonight"]);
  });

  it("skips a band whose rule the config has not delivered yet", () => {
    const model = build(
      {
        summary: summary({
          closures: [
            { ruleId: "new-stop", targetKind: "venue", from: 1170, to: 1200 },
            { ruleId: "new-pause", targetKind: "booking", bookingTypes: ["online"], ...WHOLE },
          ],
        }),
      },
      true
    );
    expect(model.items).toEqual([]);
  });

  it("drops the night-of online pause and the online channel when the banner is up", () => {
    const model = build({
      summary: summary({
        closures: [
          { ruleId: "c1", targetKind: "booking", bookingTypes: ["online", "phone"], ...WHOLE },
          { ruleId: "t1", targetKind: "booking", bookingTypes: ["online"], ...WHOLE },
        ],
      }),
      blocks: [
        {
          id: "t1",
          targetKind: "channel",
          channels: ["online"],
          startsOn: DATE,
          endsOn: DATE,
          repeatWeekdays: [],
          excludedDates: [],
          window: { version: 1, ...WHOLE },
          source: "tonight",
          expiresAt: "2026-11-09T11:00:00.000Z",
        },
      ],
      bannerShowsOnline: true,
    });
    expect(model.items).toEqual([{ kind: "paused", channels: ["phone"], from: null }]);
  });
});

describe("todayLine night-of changes", () => {
  it("leaves out an expired tonight exception", () => {
    const model = build({
      exceptions: [tonightPacing("t1", 8, "2026-11-08T19:00:00.000Z")],
    });
    expect(model.items).toEqual([]);
  });

  it("uses the service date it was given", () => {
    const model = build({
      now: new Date("2026-11-09T06:00:00Z"),
      blocks: [tonightBlock("t1", { window: { version: 1, from: 1500, to: 2880 } })],
    });
    expect(model.serviceDate).toBe(DATE);
    expect(model.items).toHaveLength(1);
  });
});
