import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Venue } from "@mbe/types";
import { getCurrentVenueId } from "./venue-context-store.js";

const mockTx = {
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
};

vi.mock("./database.js", () => ({
  prisma: {
    $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
  },
}));

vi.mock("./assume-app-role.js", () => ({
  assumeAppRole: vi.fn().mockResolvedValue(undefined),
}));

import { assumeAppRole } from "./assume-app-role.js";
import { prisma } from "./database.js";
import {
  MAX_OVERFLOW_SIBLINGS,
  getOverflowAvailability,
  listOverflowSiblings,
  type OverflowSiblingVenue,
} from "./group-overflow.js";

function makePrimaryVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "venue_primary",
    venueGroupId: "group_1",
    venueGroup: {
      id: "group_1",
      name: "Oak Group",
      slug: "oak-group",
      settings: {
        crossVenueOverflowEnabled: true,
        overflowWindowMinutes: 45,
        crossVenueRecognitionEnabled: false,
      },
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    name: "Oak Primary",
    slug: "oak-primary",
    ianaTimezone: "America/Los_Angeles",
    currencyCode: "USD",
    operatingHours: null,
    settings: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeSibling(overrides: Partial<OverflowSiblingVenue> = {}): OverflowSiblingVenue {
  return {
    id: "venue_sister",
    name: "Oak Sister",
    slug: "oak-sister",
    ianaTimezone: "America/Los_Angeles",
    hostEmergencyClose: false,
    ...overrides,
  };
}

describe("listOverflowSiblings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("queries app_cross_venue_venues inside a transaction after assumeAppRole", async () => {
    mockTx.$queryRaw.mockResolvedValueOnce([
      {
        id: "venue_s1",
        name: "Sister One",
        slug: "sister-one",
        iana_timezone: "America/New_York",
        host_emergency_close: false,
      },
    ]);

    const result = await listOverflowSiblings("group_1", "venue_primary");

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(assumeAppRole).toHaveBeenCalledWith(mockTx);
    const [strings, ...values] = mockTx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    const sql = strings.join("?");
    expect(sql).toContain("app_cross_venue_venues(");
    expect(sql).toContain("host_emergency_close = false");
    expect(sql).toContain("LIMIT ?");
    expect(values).toEqual(["group_1", "venue_primary", MAX_OVERFLOW_SIBLINGS]);
    expect(result).toEqual([
      {
        id: "venue_s1",
        name: "Sister One",
        slug: "sister-one",
        ianaTimezone: "America/New_York",
        hostEmergencyClose: false,
      },
    ]);
  });
});

describe("getOverflowAvailability", () => {
  const getDayAvailability = vi.fn();
  const listSiblings = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns siblings: [] without querying when primary venue has no group", async () => {
    const result = await getOverflowAvailability(
      {
        primaryVenue: makePrimaryVenue({ venueGroupId: null, venueGroup: undefined }),
        date: "2026-06-15",
        partySize: 4,
        preferredTime: "19:00",
      },
      { getDayAvailability, listSiblings }
    );

    expect(result).toEqual({ siblings: [] });
    expect(listSiblings).not.toHaveBeenCalled();
    expect(getDayAvailability).not.toHaveBeenCalled();
  });

  it("returns siblings: [] when crossVenueOverflowEnabled is false or missing", async () => {
    for (const settings of [
      null,
      {},
      { crossVenueOverflowEnabled: false, overflowWindowMinutes: 45 },
      { crossVenueOverflowEnabled: true, overflowWindowMinutes: -10 },
    ]) {
      const result = await getOverflowAvailability(
        {
          primaryVenue: makePrimaryVenue({
            venueGroup: {
              id: "group_1",
              name: "Oak Group",
              slug: "oak-group",
              settings,
              createdAt: "2026-01-01T00:00:00.000Z",
            },
          }),
          date: "2026-06-15",
          partySize: 4,
          preferredTime: "19:00",
        },
        { getDayAvailability, listSiblings }
      );
      expect(result).toEqual({ siblings: [] });
    }
    expect(listSiblings).not.toHaveBeenCalled();
    expect(getDayAvailability).not.toHaveBeenCalled();
  });

  it("defaults overflowWindowMinutes to 45 when omitted from group settings", async () => {
    listSiblings.mockResolvedValueOnce([makeSibling()]);
    getDayAvailability.mockResolvedValueOnce({
      slots: [
        // America/Los_Angeles in June is UTC-7: 19:00 PDT = 02:00Z next day
        { time: "2026-06-16T01:14:00.000Z", available: true }, // 18:14 (-46m, excluded)
        { time: "2026-06-16T01:15:00.000Z", available: true }, // 18:15 (-45m, included)
        { time: "2026-06-16T02:45:00.000Z", available: true }, // 19:45 (+45m, included)
        { time: "2026-06-16T02:46:00.000Z", available: true }, // 19:46 (+46m, excluded)
      ],
    });

    const result = await getOverflowAvailability(
      {
        primaryVenue: makePrimaryVenue({
          venueGroup: {
            id: "group_1",
            name: "Oak Group",
            slug: "oak-group",
            settings: { crossVenueOverflowEnabled: true },
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        }),
        date: "2026-06-15",
        partySize: 2,
        preferredTime: "19:00",
      },
      { getDayAvailability, listSiblings }
    );

    expect(result).toEqual({
      siblings: [
        {
          name: "Oak Sister",
          slug: "oak-sister",
          ianaTimezone: "America/Los_Angeles",
          slots: ["2026-06-16T01:15:00.000Z", "2026-06-16T02:45:00.000Z"],
        },
      ],
    });
  });

  it("excludes primary venue, hostEmergencyClose siblings, and caps at MAX_OVERFLOW_SIBLINGS (5)", async () => {
    listSiblings.mockResolvedValueOnce([
      makeSibling({ id: "venue_primary", slug: "oak-primary", name: "Primary Dup" }),
      makeSibling({ id: "venue_closed", slug: "oak-closed", hostEmergencyClose: true }),
      ...Array.from({ length: 7 }, (_, i) =>
        makeSibling({ id: `venue_s${i + 1}`, slug: `sister-${i + 1}`, name: `Sister ${i + 1}` })
      ),
    ]);

    const observedContexts: string[] = [];
    getDayAvailability.mockImplementation(async (venueId: string) => {
      observedContexts.push(`${venueId}:${getCurrentVenueId()}`);
      return {
        slots: [{ time: "2026-06-15T19:00:00", available: true }],
      };
    });

    const result = await getOverflowAvailability(
      {
        primaryVenue: makePrimaryVenue(),
        date: "2026-06-15",
        partySize: 2,
        preferredTime: "19:00",
      },
      { getDayAvailability, listSiblings }
    );

    expect(getDayAvailability).toHaveBeenCalledTimes(5);
    expect(result.siblings).toHaveLength(5);
    expect(result.siblings.map((s) => s.slug)).toEqual([
      "sister-1",
      "sister-2",
      "sister-3",
      "sister-4",
      "sister-5",
    ]);
    // Every sibling call runs inside its own runWithVenueContext(sibling.id, ...).
    expect(observedContexts).toEqual([
      "venue_s1:venue_s1",
      "venue_s2:venue_s2",
      "venue_s3:venue_s3",
      "venue_s4:venue_s4",
      "venue_s5:venue_s5",
    ]);
  });

  it("excludes closed dates, paused venues, unavailable slots, and strips all internal/PII fields", async () => {
    listSiblings.mockResolvedValueOnce([
      makeSibling({ id: "s_closed", slug: "closed-sister", name: "Closed Sister" }),
      makeSibling({ id: "s_paused", slug: "paused-sister", name: "Paused Sister" }),
      makeSibling({ id: "s_open", slug: "open-sister", name: "Open Sister" }),
    ]);

    getDayAvailability.mockImplementation(async (venueId: string) => {
      if (venueId === "s_closed") {
        return {
          slots: [{ time: "2026-06-15T19:00:00", available: true }],
          closure: { message: "Private buyout" },
        };
      }
      if (venueId === "s_paused") {
        return {
          slots: [{ time: "2026-06-15T19:00:00", available: true }],
          bookingPaused: { message: "Paused" },
        };
      }
      return {
        slots: [
          {
            time: "2026-06-15T19:00:00",
            available: false,
            tables: [{ id: "tbl_secret", name: "VIP", capacity: 4, minCovers: 1, maxCovers: 4 }],
          },
          {
            time: "2026-06-15T19:30:00",
            available: true,
            tables: [{ id: "tbl_1", name: "T1", capacity: 4, minCovers: 1, maxCovers: 4 }],
            combination: {
              id: "cmb_1",
              name: "T1+T2",
              tableIds: ["tbl_1", "tbl_2"],
              minSeats: 4,
              maxSeats: 6,
            },
            service: { id: "svc_dinner", name: "Dinner" },
          },
          {
            time: "2026-06-15T19:30:00",
            available: true,
          },
        ],
      };
    });

    const result = await getOverflowAvailability(
      {
        primaryVenue: makePrimaryVenue(),
        date: "2026-06-15",
        partySize: 4,
        preferredTime: "19:00",
      },
      { getDayAvailability, listSiblings }
    );

    expect(result).toEqual({
      siblings: [
        {
          name: "Open Sister",
          slug: "open-sister",
          ianaTimezone: "America/Los_Angeles",
          slots: ["2026-06-15T19:30:00"],
        },
      ],
    });
    expect(Object.keys(result.siblings[0]!).sort()).toEqual([
      "ianaTimezone",
      "name",
      "slots",
      "slug",
    ]);
  });

  it("handles midnight wraparound within ±overflowWindowMinutes", async () => {
    listSiblings.mockResolvedValueOnce([
      makeSibling({ id: "s_late", slug: "late-sister", name: "Late Sister" }),
    ]);
    getDayAvailability.mockResolvedValueOnce({
      slots: [
        // 23:30 PDT = 06:30Z on 2026-06-16; 00:00 PDT next day = 07:00Z on 2026-06-16 (+30m)
        { time: "2026-06-16T07:00:00.000Z", available: true },
        // 00:30 PDT next day = 07:30Z on 2026-06-16 (+60m, outside ±45m)
        { time: "2026-06-16T07:30:00.000Z", available: true },
      ],
    });

    const result = await getOverflowAvailability(
      {
        primaryVenue: makePrimaryVenue(),
        date: "2026-06-15",
        partySize: 2,
        preferredTime: "23:30",
      },
      { getDayAvailability, listSiblings }
    );

    expect(result.siblings[0]?.slots).toEqual(["2026-06-16T07:00:00.000Z"]);
  });

  it("matches a time asked for after midnight to the end of the service day (#14382)", async () => {
    listSiblings.mockResolvedValueOnce([
      makeSibling({ id: "s_late", slug: "late-sister", name: "Late Sister" }),
    ]);
    getDayAvailability.mockResolvedValueOnce({
      slots: [
        // 19:00 PDT; 23:45, 00:30 and 01:30 PDT of the same service.
        { time: "2026-06-16T02:00:00.000Z", available: true },
        { time: "2026-06-16T06:45:00.000Z", available: true },
        { time: "2026-06-16T07:30:00.000Z", available: true },
        { time: "2026-06-16T08:30:00.000Z", available: true },
      ],
    });

    const result = await getOverflowAvailability(
      {
        primaryVenue: makePrimaryVenue(),
        date: "2026-06-15",
        partySize: 2,
        preferredTime: "00:30",
      },
      { getDayAvailability, listSiblings }
    );

    expect(result.siblings[0]?.slots).toEqual([
      "2026-06-16T06:45:00.000Z",
      "2026-06-16T07:30:00.000Z",
    ]);
  });

  it("logs a warning and skips a sibling whose availability lookup throws", async () => {
    const logger = { warn: vi.fn() };
    listSiblings.mockResolvedValueOnce([
      makeSibling({ id: "s_bad", slug: "bad-sister", name: "Bad Sister" }),
      makeSibling({ id: "s_good", slug: "good-sister", name: "Good Sister" }),
    ]);
    getDayAvailability.mockImplementation(async (venueId: string) => {
      if (venueId === "s_bad") throw new Error("boom");
      return { slots: [{ time: "2026-06-15T19:00:00", available: true }] };
    });

    const result = await getOverflowAvailability(
      {
        primaryVenue: makePrimaryVenue(),
        date: "2026-06-15",
        partySize: 2,
        preferredTime: "19:00",
        logger,
      },
      { getDayAvailability, listSiblings }
    );

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(result.siblings.map((s) => s.slug)).toEqual(["good-sister"]);
  });
});
