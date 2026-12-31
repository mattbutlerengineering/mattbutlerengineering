import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        count: vi.fn(),
      },
      venueGroup: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        count: vi.fn(),
      },
      dateException: { findMany: vi.fn(async () => []) },
      weeklyScheduleService: { findMany: vi.fn(async () => []) },
      venueMembership: {
        create: vi.fn(),
        count: vi.fn(),
        findMany: vi.fn(),
      },
      $queryRaw: vi.fn(),
      $transaction: vi.fn(),
    },
  });
});

import {
  venueService,
  venueGroupService,
  VenueBootstrapForbiddenError,
  VenueCapReachedError,
  VenueGroupHasVenuesError,
  MAX_VENUES_PER_ACCOUNT,
} from "./venue.js";
import { prisma } from "./database.js";
import { getCurrentVenueId } from "./venue-context-store.js";

const NOW = new Date("2026-05-01T12:00:00Z");

function makePrismaVenueGroup(overrides: Record<string, unknown> = {}) {
  return {
    id: "group-1",
    name: "Test Group",
    slug: "test-group",
    settings: null,
    createdAt: NOW,
    ...overrides,
  };
}

function makePrismaVenue(overrides: Record<string, unknown> = {}) {
  return {
    id: "venue-1",
    venueGroupId: "group-1",
    venueGroup: makePrismaVenueGroup(),
    name: "Test Venue",
    slug: "test-venue",
    ianaTimezone: "America/Los_Angeles",
    currencyCode: "USD",
    operatingHours: {
      monday: { open: "11:00", close: "22:00" },
      tuesday: { open: "11:00", close: "22:00" },
      sunday: { open: "11:00", close: "22:00", closed: true },
    },
    settings: {
      slotIntervalMinutes: 15,
      lastSeatingBuffer: 90,
      defaultReservationDuration: 90,
    },
    depositEnabled: true,
    depositType: "flat",
    depositAmountCents: 2500,
    freeCancellationHours: 24,
    lateCancellationFeePercent: 50,
    noShowFeePercent: 100,
    timeUpgradeMode: "DISABLED",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/**
 * A raw `venues` row joined to its group, as `venueService.list`'s
 * `app_cross_venue_venues()` query returns it — Postgres column names and
 * Postgres types, not Prisma's camelCase field names (ADR-026 §3, #5369).
 */
function makeCrossVenueRow(overrides: Record<string, unknown> = {}) {
  const venue = makePrismaVenue();
  return {
    id: venue.id,
    venue_group_id: venue.venueGroupId,
    name: venue.name,
    slug: venue.slug,
    iana_timezone: venue.ianaTimezone,
    currency_code: venue.currencyCode,
    operating_hours: venue.operatingHours,
    settings: venue.settings,
    created_at: venue.createdAt,
    updated_at: venue.updatedAt,
    group_id: "group-1",
    group_name: "Test Group",
    group_slug: "test-group",
    group_settings: null,
    group_created_at: NOW,
    ...overrides,
  };
}

/**
 * Answers `list`'s two `$queryRaw` calls by SQL shape rather than call order:
 * they are issued concurrently, so a `mockResolvedValueOnce` pair would couple
 * the test to `Promise.all`'s scheduling.
 */
/** Role statements from each `venueService.list` transaction. */
let roleStatements: string[] = [];
let crossVenueQueryRaw: ReturnType<typeof vi.fn> = vi.fn();

function mockCrossVenueQueries(rows: unknown[], total: number): void {
  roleStatements = [];
  crossVenueQueryRaw = vi.fn((strings: TemplateStringsArray) =>
    Promise.resolve(strings.join("").includes("count(") ? [{ total }] : rows)
  );
  vi.mocked(prisma.$queryRaw).mockImplementation(crossVenueQueryRaw as never);
  vi.mocked(prisma.$transaction).mockImplementation((async (
    fn: (tx: unknown) => Promise<unknown>
  ) =>
    fn({
      $executeRawUnsafe: vi.fn(async (sql: string) => {
        roleStatements.push(sql);
        return 0;
      }),
      $queryRaw: crossVenueQueryRaw,
    })) as never);
}

/** The SQL text of every `$queryRaw` call made so far, tagged template joined. */
function crossVenueSqlCalls(): string[] {
  return crossVenueQueryRaw.mock.calls.map((call) =>
    (call[0] as unknown as TemplateStringsArray).join("")
  );
}

/** The bound values of every `$queryRaw` call made so far. */
function crossVenueValueCalls(): unknown[][] {
  return crossVenueQueryRaw.mock.calls.map((call) => call.slice(1));
}

/** Minimal interactive-transaction client shape used by create() seeding tests. */
interface TxLike {
  venue: { create: Mock };
  venueMembership: { create: Mock; count?: Mock };
  $executeRaw: Mock;
  $executeRawUnsafe: Mock;
}

/** A `$executeRaw` stub satisfying `setVenueContext`'s call in every create() test below. */
function makeTxExecuteRaw(): Mock {
  return vi.fn().mockResolvedValue(0);
}

describe("venueGroupService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("list", () => {
    it("returns paginated venue groups", async () => {
      const dbGroup = makePrismaVenueGroup();
      vi.mocked(prisma.venueGroup.findMany).mockResolvedValueOnce([dbGroup] as never);
      vi.mocked(prisma.venueGroup.count).mockResolvedValueOnce(1 as never);

      const result = await venueGroupService.list(1, 10);

      expect(result.data).toHaveLength(1);
      const [group] = result.data;
      if (!group) throw new Error("expected a venue group");
      expect(group.id).toBe("group-1");
      expect(group.slug).toBe("test-group");
      expect(typeof group.createdAt).toBe("string");
      expect(result.pagination.total).toBe(1);
    });

    it("calculates pagination for multiple pages", async () => {
      vi.mocked(prisma.venueGroup.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.venueGroup.count).mockResolvedValueOnce(30 as never);

      const result = await venueGroupService.list(2, 10);

      expect(result.pagination).toEqual({
        page: 2,
        limit: 10,
        total: 30,
        totalPages: 3,
        hasNext: true,
        hasPrev: true,
      });
    });
  });

  describe("getById", () => {
    it("returns mapped group when found", async () => {
      vi.mocked(prisma.venueGroup.findUnique).mockResolvedValueOnce(
        makePrismaVenueGroup() as never
      );

      const result = await venueGroupService.getById("group-1");

      expect(result).not.toBeNull();
      expect(result!.name).toBe("Test Group");
    });

    it("returns null when not found", async () => {
      vi.mocked(prisma.venueGroup.findUnique).mockResolvedValueOnce(null as never);

      const result = await venueGroupService.getById("missing");

      expect(result).toBeNull();
    });
  });

  describe("getBySlug", () => {
    it("returns group by slug", async () => {
      vi.mocked(prisma.venueGroup.findUnique).mockResolvedValueOnce(
        makePrismaVenueGroup() as never
      );

      const result = await venueGroupService.getBySlug("test-group");

      expect(result!.slug).toBe("test-group");
    });
  });

  describe("create", () => {
    it("creates a venue group", async () => {
      vi.mocked(prisma.venueGroup.create).mockResolvedValueOnce(makePrismaVenueGroup() as never);

      const result = await venueGroupService.create({
        name: "Test Group",
        slug: "test-group",
      });

      expect(result.name).toBe("Test Group");
      expect(prisma.venueGroup.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ name: "Test Group", slug: "test-group" }),
      });
    });
  });

  describe("update", () => {
    it("updates specified fields", async () => {
      vi.mocked(prisma.venueGroup.update).mockResolvedValueOnce(
        makePrismaVenueGroup({ name: "Updated" }) as never
      );

      const result = await venueGroupService.update("group-1", { name: "Updated" });

      expect(result!.name).toBe("Updated");
    });

    it("returns null for P2025", async () => {
      vi.mocked(prisma.venueGroup.update).mockRejectedValueOnce({ code: "P2025" } as never);

      const result = await venueGroupService.update("missing", { name: "X" });

      expect(result).toBeNull();
    });

    it("re-throws non-P2025 errors", async () => {
      vi.mocked(prisma.venueGroup.update).mockRejectedValueOnce(new Error("DB error") as never);

      await expect(venueGroupService.update("group-1", { name: "X" })).rejects.toThrow("DB error");
    });
  });

  describe("delete", () => {
    it("returns true on success", async () => {
      vi.mocked(prisma.venueGroup.delete).mockResolvedValueOnce(undefined as never);

      expect(await venueGroupService.delete("group-1")).toBe(true);
    });

    it("returns false for P2025", async () => {
      vi.mocked(prisma.venueGroup.delete).mockRejectedValueOnce({ code: "P2025" } as never);

      expect(await venueGroupService.delete("missing")).toBe(false);
    });

    it("throws VenueGroupHasVenuesError when linked venues exist (P2003)", async () => {
      vi.mocked(prisma.venueGroup.delete).mockRejectedValueOnce({ code: "P2003" } as never);

      await expect(venueGroupService.delete("group-1")).rejects.toBeInstanceOf(
        VenueGroupHasVenuesError
      );
    });
  });
});

describe("venueService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("list", () => {
    it("returns paginated venues with venueGroup included, read through the cross-venue escape hatch (#5369)", async () => {
      mockCrossVenueQueries([makeCrossVenueRow()], 1);

      const result = await venueService.list(1, 10);

      expect(result.data).toHaveLength(1);
      const [venue] = result.data;
      if (!venue) throw new Error("expected a venue");
      expect(venue.id).toBe("venue-1");
      expect(venue.venueGroup?.name).toBe("Test Group");
      expect(venue.ianaTimezone).toBe("America/Los_Angeles");
      expect(typeof venue.createdAt).toBe("string");
      expect(result.pagination.total).toBe(1);
    });

    it("reads through app_cross_venue_venues(), never the venue delegate (which depends on owner-bypass)", async () => {
      mockCrossVenueQueries([makeCrossVenueRow()], 1);

      await venueService.list(1, 10);

      // The admin list is irreducibly cross-venue, so under
      // FORCE ROW LEVEL SECURITY a delegate read returns zero rows — see
      // ADR-026 §3 and the migration that adds this function.
      for (const sql of crossVenueSqlCalls()) {
        expect(sql).toContain("app_cross_venue_venues(");
      }
      expect(prisma.venue.findMany).not.toHaveBeenCalled();
      expect(prisma.venue.count).not.toHaveBeenCalled();
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(roleStatements).toEqual([
        'SET LOCAL ROLE "app_reservations"',
        'SET LOCAL ROLE "app_reservations"',
      ]);
    });

    it("filters by venueGroupId when provided, as a bound parameter on both queries", async () => {
      mockCrossVenueQueries([], 0);

      await venueService.list(1, 10, "group-1");

      // Both the page query and the count query go through the same function
      // with the same filter, so the total matches the page's own scope.
      expect(crossVenueSqlCalls()).toHaveLength(2);
      for (const values of crossVenueValueCalls()) {
        expect(values).toContain("group-1");
      }
    });

    it("passes NULL when venueGroupId is omitted, so every venue is in scope", async () => {
      mockCrossVenueQueries([], 0);

      await venueService.list(1, 10);

      for (const values of crossVenueValueCalls()) {
        expect(values[0]).toBeNull();
      }
    });

    it("maps a venue with no venue group to a null venueGroupId and no venueGroup", async () => {
      mockCrossVenueQueries(
        [
          makeCrossVenueRow({
            venue_group_id: null,
            group_id: null,
            group_name: null,
            group_slug: null,
            group_settings: null,
            group_created_at: null,
          }),
        ],
        1
      );

      const result = await venueService.list(1, 10);

      const [venue] = result.data;
      if (!venue) throw new Error("expected a venue");
      expect(venue.venueGroupId).toBeNull();
      expect(venue.venueGroup).toBeUndefined();
    });
  });

  describe("listForMember", () => {
    it("resolves the member's venue ids from venue_memberships (no RLS read), never a cross-venue venue.findMany (#5369)", async () => {
      vi.mocked(prisma.venueMembership.findMany).mockResolvedValueOnce([
        { venueId: "venue-1" },
      ] as never);
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce(makePrismaVenue() as never);

      const result = await venueService.listForMember("auth0|user-1", 1, 10);

      expect(prisma.venueMembership.findMany).toHaveBeenCalledWith({
        where: { userSub: "auth0|user-1" },
        select: { venueId: true },
        distinct: ["venueId"],
      });
      expect(result.data).toHaveLength(1);
      const [venue] = result.data;
      if (!venue) throw new Error("expected a venue");
      expect(venue.id).toBe("venue-1");
      expect(prisma.venue.findMany).not.toHaveBeenCalled();
    });

    it("reads each member venue inside its own runWithVenueContext (one venue at a time)", async () => {
      // `venueIds.map(...)` invokes `runWithVenueContext` synchronously in
      // array order (`AsyncLocalStorage.run` calls its callback synchronously
      // before any `await` inside it), so the two mocked calls below fire in
      // the same order `getMemberVenueIds` returned.
      vi.mocked(prisma.venueMembership.findMany).mockResolvedValueOnce([
        { venueId: "venue-1" },
        { venueId: "venue-2" },
      ] as never);
      const observedVenueIds: Array<string | null> = [];
      vi.mocked(prisma.venue.findUnique)
        .mockImplementationOnce((async () => {
          observedVenueIds.push(getCurrentVenueId());
          return makePrismaVenue({ id: "venue-1", name: "Alpha" });
        }) as never)
        .mockImplementationOnce((async () => {
          observedVenueIds.push(getCurrentVenueId());
          return makePrismaVenue({ id: "venue-2", name: "Bravo" });
        }) as never);

      await venueService.listForMember("auth0|user-1", 1, 10);

      expect(observedVenueIds).toEqual(["venue-1", "venue-2"]);
      // The context must not leak past listForMember's own execution.
      expect(getCurrentVenueId()).toBeNull();
    });

    it("returns both of a member's venues, sorted by name, when they belong to more than one", async () => {
      vi.mocked(prisma.venueMembership.findMany).mockResolvedValueOnce([
        { venueId: "venue-1" },
        { venueId: "venue-2" },
      ] as never);
      vi.mocked(prisma.venue.findUnique)
        .mockResolvedValueOnce(makePrismaVenue({ id: "venue-1", name: "Zeta" }) as never)
        .mockResolvedValueOnce(makePrismaVenue({ id: "venue-2", name: "Alpha" }) as never);

      const result = await venueService.listForMember("auth0|user-1", 1, 10);

      expect(result.data.map((v) => v.id)).toEqual(["venue-2", "venue-1"]);
      expect(result.pagination.total).toBe(2);
    });

    it("sorts mixed-case and accented names the way the database collation did, not by code unit", async () => {
      // The removed `orderBy: { name: "asc" }` sorted with Postgres's en_US
      // collation; a raw `<` comparison would put "Bravo" before "alpha" and
      // "Éclair" after "zeta", changing which venues land on page 1.
      vi.mocked(prisma.venueMembership.findMany).mockResolvedValueOnce([
        { venueId: "v-zeta" },
        { venueId: "v-eclair" },
        { venueId: "v-bravo" },
        { venueId: "v-alpha" },
      ] as never);
      vi.mocked(prisma.venue.findUnique)
        .mockResolvedValueOnce(makePrismaVenue({ id: "v-zeta", name: "zeta" }) as never)
        .mockResolvedValueOnce(makePrismaVenue({ id: "v-eclair", name: "Éclair" }) as never)
        .mockResolvedValueOnce(makePrismaVenue({ id: "v-bravo", name: "Bravo" }) as never)
        .mockResolvedValueOnce(makePrismaVenue({ id: "v-alpha", name: "alpha" }) as never);

      const result = await venueService.listForMember("auth0|user-1", 1, 10);

      expect(result.data.map((v) => v.name)).toEqual(["alpha", "Bravo", "Éclair", "zeta"]);
    });

    it("filters out a venue id whose row no longer exists", async () => {
      vi.mocked(prisma.venueMembership.findMany).mockResolvedValueOnce([
        { venueId: "venue-1" },
        { venueId: "venue-deleted" },
      ] as never);
      vi.mocked(prisma.venue.findUnique)
        .mockResolvedValueOnce(makePrismaVenue({ id: "venue-1" }) as never)
        .mockResolvedValueOnce(null as never);

      const result = await venueService.listForMember("auth0|user-1", 1, 10);

      expect(result.data).toHaveLength(1);
      expect(result.pagination.total).toBe(1);
    });

    it("filters the fanned-out venues by venueGroupId in-process", async () => {
      vi.mocked(prisma.venueMembership.findMany).mockResolvedValueOnce([
        { venueId: "venue-1" },
        { venueId: "venue-2" },
      ] as never);
      vi.mocked(prisma.venue.findUnique)
        .mockResolvedValueOnce(makePrismaVenue({ id: "venue-1", venueGroupId: "group-1" }) as never)
        .mockResolvedValueOnce(
          makePrismaVenue({ id: "venue-2", venueGroupId: "group-2" }) as never
        );

      const result = await venueService.listForMember("auth0|user-1", 1, 10, "group-1");

      expect(result.data.map((v) => v.id)).toEqual(["venue-1"]);
      expect(result.pagination.total).toBe(1);
    });

    it("returns an empty page when the user holds no membership at all", async () => {
      vi.mocked(prisma.venueMembership.findMany).mockResolvedValueOnce([] as never);

      const result = await venueService.listForMember("auth0|no-memberships", 1, 10);

      expect(result.data).toEqual([]);
      expect(result.pagination.total).toBe(0);
      expect(prisma.venue.findUnique).not.toHaveBeenCalled();
    });
  });

  describe("getById", () => {
    it("returns mapped venue with venueGroup", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce(makePrismaVenue() as never);

      const result = await venueService.getById("venue-1");

      expect(result).not.toBeNull();
      expect(result!.settings).toEqual(expect.objectContaining({ slotIntervalMinutes: 15 }));
    });

    it("returns null when not found", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce(null as never);

      expect(await venueService.getById("missing")).toBeNull();
    });
  });

  describe("getBySlug", () => {
    it("returns venue by slug", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(makePrismaVenue() as never);

      const result = await venueService.getBySlug("test-venue");

      expect(result!.slug).toBe("test-venue");
    });

    it("filters by venueGroupId when provided", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(null as never);

      await venueService.getBySlug("test-venue", "group-1");

      expect(prisma.venue.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { slug: "test-venue", venueGroupId: "group-1" },
        })
      );
    });
  });

  describe("getPublicBySlug (#4022)", () => {
    it("returns only the curated PublicVenue projection", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(makePrismaVenue() as never);

      const result = await venueService.getPublicBySlug("test-venue");

      expect(result).toEqual({
        id: "venue-1",
        name: "Test Venue",
        slug: "test-venue",
        ianaTimezone: "America/Los_Angeles",
        operatingHours: {
          monday: { open: "11:00", close: "22:00" },
          tuesday: { open: "11:00", close: "22:00" },
          sunday: { open: "11:00", close: "22:00", closed: true },
        },
      });
    });

    it("selects only the projected columns from Prisma — never venueGroup", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(makePrismaVenue() as never);

      await venueService.getPublicBySlug("test-venue");

      expect(prisma.venue.findFirst).toHaveBeenCalledWith({
        where: { slug: "test-venue" },
        select: {
          id: true,
          name: true,
          slug: true,
          ianaTimezone: true,
          operatingHours: true,
          settings: true,
        },
      });
    });

    it("returns null when the venue does not exist", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(null as never);

      expect(await venueService.getPublicBySlug("missing")).toBeNull();
    });

    // #4979: guests at venues that seat more than the widget's hardcoded
    // default of 8 were silently unable to select their real party size, and
    // the "please call us" fallback carried no phone number. Forwarding both
    // from the venue's settings JSON blob lets the widget offer a real cap
    // and a real number, with no schema migration (settings is already Json).
    it("forwards maxPartySize and phone from settings", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
        makePrismaVenue({ settings: { maxPartySize: 12, phone: "+1-555-0100" } }) as never
      );

      const result = await venueService.getPublicBySlug("test-venue");

      expect(result).toMatchObject({
        settings: { maxPartySize: 12 },
        phone: "+1-555-0100",
      });
    });

    it("omits settings and phone when the venue has no maxPartySize/phone configured", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(makePrismaVenue() as never);

      const result = await venueService.getPublicBySlug("test-venue");

      expect(result?.settings).toBeUndefined();
      expect(result?.phone).toBeUndefined();
    });
  });

  describe("getPolicyById", () => {
    it("reports no deposit in a currency we do not charge, whatever is stored (#15104)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce(
        makePrismaVenue({ currencyCode: "KWD" }) as never
      );
      // No amount either: a risky guest owes one even where the venue's own policy is off (#11764).
      expect(await venueService.getPolicyById("venue-1")).toMatchObject({
        depositEnabled: false,
        depositAmountCents: null,
      });
    });

    it("returns the typed policy projection for the venue", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce(makePrismaVenue() as never);

      const result = await venueService.getPolicyById("venue-1");

      expect(result).toEqual({
        id: "venue-1",
        slug: "test-venue",
        currencyCode: "USD",
        depositEnabled: true,
        depositType: "flat",
        depositAmountCents: 2500,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      });
    });

    it("selects only the policy columns (no raw row leaks through the seam)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce(makePrismaVenue() as never);

      await venueService.getPolicyById("venue-1");

      expect(prisma.venue.findUnique).toHaveBeenCalledWith({
        where: { id: "venue-1" },
        select: {
          id: true,
          slug: true,
          currencyCode: true,
          depositEnabled: true,
          depositType: true,
          depositAmountCents: true,
          freeCancellationHours: true,
          lateCancellationFeePercent: true,
          noShowFeePercent: true,
        },
      });
    });

    it("returns null when the venue is not found", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce(null as never);

      expect(await venueService.getPolicyById("missing")).toBeNull();
    });
  });

  describe("getPolicyBySlug", () => {
    it("returns the typed policy projection by slug", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(makePrismaVenue() as never);

      const result = await venueService.getPolicyBySlug("test-venue");

      expect(result?.depositType).toBe("flat");
      expect(result?.depositAmountCents).toBe(2500);
      expect(result?.freeCancellationHours).toBe(24);
    });

    it("selects only the policy columns filtered by slug", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(makePrismaVenue() as never);

      await venueService.getPolicyBySlug("test-venue");

      expect(prisma.venue.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { slug: "test-venue" },
          select: expect.objectContaining({ depositEnabled: true, noShowFeePercent: true }),
        })
      );
    });

    it("returns null when the venue is not found", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(null as never);

      expect(await venueService.getPolicyBySlug("missing")).toBeNull();
    });
  });

  describe("getPublicConfigBySlug", () => {
    it("shows guests no deposit in a currency we do not charge (#15104)", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
        makePrismaVenue({ currencyCode: "KWD" }) as never
      );
      const result = await venueService.getPublicConfigBySlug("test-venue");
      expect(result?.deposit).toMatchObject({ enabled: false, amountCents: null });
    });

    it("maps base config plus deposit policy into the public shape", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(makePrismaVenue() as never);

      const result = await venueService.getPublicConfigBySlug("test-venue");

      expect(result).toEqual({
        name: "Test Venue",
        slug: "test-venue",
        ianaTimezone: "America/Los_Angeles",
        currencyCode: "USD",
        operatingHours: expect.objectContaining({
          monday: { open: "11:00", close: "22:00" },
        }),
        settings: {
          defaultReservationDuration: 90,
          maxPartySize: undefined,
          maxAdvanceBooking: undefined,
          slotIntervalMinutes: 15,
        },
        deposit: {
          enabled: true,
          depositType: "flat",
          amountCents: 2500,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        },
        timeUpgradesEnabled: false,
        confirmationEmailEnabled: true,
        // This venue's settings carry no `profile`, so the allow-listed
        // projection is empty rather than absent (#7250).
        profile: {},
      });
    });

    it("publishes the contact requirements only when switched on (#13792)", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
        makePrismaVenue({ settings: { requirePhone: true, requireEmail: false } }) as never
      );

      const result = await venueService.getPublicConfigBySlug("test-venue");

      expect(result?.settings.requirePhone).toBe(true);
      expect(result?.settings).not.toHaveProperty("requireEmail");
    });

    it("publishes whether confirmation emails are on, defaulting to on (#13926)", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
        makePrismaVenue({ settings: {} }) as never
      );
      const unset = await venueService.getPublicConfigBySlug("test-venue");
      expect(unset?.confirmationEmailEnabled).toBe(true);

      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
        makePrismaVenue({ settings: { confirmationEmailEnabled: false } }) as never
      );
      const off = await venueService.getPublicConfigBySlug("test-venue");
      expect(off?.confirmationEmailEnabled).toBe(false);
    });

    it("exposes timeUpgradesEnabled strictly when timeUpgradeMode is ACTIVE without leaking the mode (#13625)", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
        makePrismaVenue({ timeUpgradeMode: "DISABLED" }) as never
      );
      const disabled = await venueService.getPublicConfigBySlug("test-venue");
      expect(disabled?.timeUpgradesEnabled).toBe(false);
      expect(disabled).not.toHaveProperty("timeUpgradeMode");

      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
        makePrismaVenue({ timeUpgradeMode: "OBSERVATION" }) as never
      );
      const observation = await venueService.getPublicConfigBySlug("test-venue");
      expect(observation?.timeUpgradesEnabled).toBe(false);
      expect(observation).not.toHaveProperty("timeUpgradeMode");

      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
        makePrismaVenue({ timeUpgradeMode: "ACTIVE" }) as never
      );
      const active = await venueService.getPublicConfigBySlug("test-venue");
      expect(active?.timeUpgradesEnabled).toBe(true);
      expect(active).not.toHaveProperty("timeUpgradeMode");
    });

    it("never exposes id or venueGroupId on the public config", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(makePrismaVenue() as never);

      const result = await venueService.getPublicConfigBySlug("test-venue");

      expect(result).not.toHaveProperty("id");
      expect(result).not.toHaveProperty("venueGroupId");
    });

    describe("settings.theme", () => {
      const THEME = { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" };

      it("exposes a valid saved theme and no other settings keys", async () => {
        vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
          makePrismaVenue({ settings: { theme: THEME, autoDepositAfterNoShows: 2 } }) as never
        );

        const result = await venueService.getPublicConfigBySlug("test-venue");

        expect(result?.theme).toEqual(THEME);
        expect(result?.settings).not.toHaveProperty("autoDepositAfterNoShows");
      });

      it("omits an invalid stored theme instead of failing", async () => {
        vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
          makePrismaVenue({ settings: { theme: { ...THEME, accent: "red" } } }) as never
        );

        const result = await venueService.getPublicConfigBySlug("test-venue");

        expect(result).not.toBeNull();
        expect(result?.theme).toBeUndefined();
      });

      it("omits the theme when settings are null", async () => {
        vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
          makePrismaVenue({ settings: null }) as never
        );

        const result = await venueService.getPublicConfigBySlug("test-venue");

        expect(result?.theme).toBeUndefined();
      });
    });

    // #7250: `settings` is free-form JSON, so the profile must be projected
    // through the allow-list rather than spread. These pin the projection
    // itself; `routes/public-venues.test.ts` pins the route's serializer.
    describe("settings.profile allow-list", () => {
      const PROFILE = {
        type: "fine_dining",
        cuisines: ["Italian"],
        address: {
          line1: "1 Market St",
          city: "Seattle",
          region: "WA",
          postalCode: "98101",
          country: "US",
        },
        website: "https://example.com",
        description: "A small room with a long bar.",
      };

      function mockVenueWithSettings(settings: Record<string, unknown>): void {
        vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
          makePrismaVenue({ settings }) as never
        );
      }

      it("exposes every allow-listed profile field", async () => {
        mockVenueWithSettings({ slotIntervalMinutes: 15, profile: PROFILE });

        const result = await venueService.getPublicConfigBySlug("test-venue");

        expect(result?.profile).toEqual(PROFILE);
      });

      it("drops operational settings that share the blob", async () => {
        mockVenueWithSettings({
          autoDepositAfterNoShows: 2,
          guestModificationCutoffHours: 24,
          profile: { type: "cafe" },
        });

        const result = await venueService.getPublicConfigBySlug("test-venue");

        expect(result?.profile).toEqual({ type: "cafe" });
      });

      it("drops keys smuggled inside profile itself", async () => {
        mockVenueWithSettings({
          profile: { type: "bar", stripeSecretKey: "sk_live_nope", internalNote: "staff only" },
        });

        const result = await venueService.getPublicConfigBySlug("test-venue");

        expect(result?.profile).toEqual({ type: "bar" });
      });

      it("returns an empty profile when the venue has none", async () => {
        mockVenueWithSettings({ slotIntervalMinutes: 15 });

        const result = await venueService.getPublicConfigBySlug("test-venue");

        expect(result?.profile).toEqual({});
      });

      it("fails closed on a stored profile that no longer validates", async () => {
        mockVenueWithSettings({ profile: { type: "cafe", website: "javascript:alert(1)" } });

        const result = await venueService.getPublicConfigBySlug("test-venue");

        expect(result?.profile).toEqual({});
      });

      it("exposes active booking experiences and omits inactive ones (#12879)", async () => {
        mockVenueWithSettings({
          experiences: [
            { id: "chef", name: "Chef's Counter", prepayCents: 12000, active: true },
            { id: "old", name: "Retired Menu", prepayCents: 5000, active: false },
          ],
        });

        const result = await venueService.getPublicConfigBySlug("test-venue");

        expect(result?.experiences).toEqual([
          { id: "chef", name: "Chef's Counter", prepayCents: 12000, active: true },
        ]);
      });
      it("exposes guestBotEnabled only when explicitly true (#12949)", async () => {
        vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
          makePrismaVenue({ settings: { guestBotEnabled: true } }) as never
        );
        expect(
          (await venueService.getPublicConfigBySlug("test-venue"))?.settings.guestBotEnabled
        ).toBe(true);

        vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
          makePrismaVenue({ settings: { guestBotEnabled: false } }) as never
        );
        expect(
          (await venueService.getPublicConfigBySlug("test-venue"))?.settings.guestBotEnabled
        ).toBeUndefined();

        vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(
          makePrismaVenue({ settings: null }) as never
        );
        expect(
          (await venueService.getPublicConfigBySlug("test-venue"))?.settings.guestBotEnabled
        ).toBeUndefined();
      });
    });

    it("returns null when the venue is not found", async () => {
      vi.mocked(prisma.venue.findFirst).mockResolvedValueOnce(null as never);

      expect(await venueService.getPublicConfigBySlug("missing")).toBeNull();
    });
  });

  describe("create", () => {
    // ADR-026 §3.3 item 8 / #5369 PR 7: the ownerSub-less branch now runs the
    // insert inside an explicit `prisma.$transaction` too (previously the
    // top-level `prisma.venue.create` directly), so `setVenueContext` can set
    // `app.venue_id` to the generated id on the SAME transaction — there is
    // no prior venue context for a row that doesn't exist yet.
    function mockTransactionOnce(venueCreate: Mock): void {
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: TxLike) => Promise<unknown>
      ) =>
        fn({
          venue: { create: venueCreate },
          venueMembership: { create: vi.fn(), count: vi.fn() },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);
    }

    it("creates venue with all fields", async () => {
      const venueCreate = vi.fn().mockResolvedValue(makePrismaVenue());
      mockTransactionOnce(venueCreate);

      const result = await venueService.create({
        name: "Test Venue",
        slug: "test-venue",
        ianaTimezone: "America/Los_Angeles",
        venueGroupId: "group-1",
      });

      expect(result.name).toBe("Test Venue");
      expect(venueCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            id: expect.any(String),
            name: "Test Venue",
            currencyCode: "USD",
          }),
        })
      );
    });

    it("sets app.venue_id to the generated id on the same transaction before the insert", async () => {
      const venueCreate = vi.fn().mockResolvedValue(makePrismaVenue());
      const executeRaw = makeTxExecuteRaw();
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: TxLike) => Promise<unknown>
      ) =>
        fn({
          venue: { create: venueCreate },
          venueMembership: { create: vi.fn(), count: vi.fn() },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: executeRaw,
        })) as never);

      await venueService.create({ name: "Venue", slug: "venue", ianaTimezone: "UTC" });

      const insertedId = (venueCreate.mock.calls[0]?.[0] as { data: { id: string } }).data.id;
      expect(executeRaw).toHaveBeenCalledTimes(1);
      // `setVenueContext`'s tagged-template call binds the venue id as its
      // one parameter — matching resolve-venue.test.ts's own convention for
      // asserting a tagged-template call's bound values.
      expect(executeRaw.mock.calls[0]?.slice(1)).toEqual([insertedId]);
      // Called BEFORE the insert, not after.
      expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        venueCreate.mock.invocationCallOrder[0]!
      );
    });

    it("defaults currencyCode to USD", async () => {
      const venueCreate = vi.fn().mockResolvedValue(makePrismaVenue());
      mockTransactionOnce(venueCreate);

      await venueService.create({
        name: "Venue",
        slug: "venue",
        ianaTimezone: "UTC",
      });

      expect(venueCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ currencyCode: "USD" }),
        })
      );
    });
  });

  describe("create ownership seeding", () => {
    it("seeds an owner VenueMembership atomically when ownerSub is provided", async () => {
      const created = makePrismaVenue();
      const venueCreate = vi.fn().mockResolvedValue(created);
      const membershipCreate = vi.fn().mockResolvedValue({
        id: "vm-1",
        userSub: "auth0|owner-1",
        venueId: "venue-1",
        role: "owner",
        createdAt: NOW,
        updatedAt: NOW,
      });
      // No `isAdmin` passed: the bootstrap invariant applies (fail-closed
      // default), so the transaction must be able to answer the count.
      const membershipCount = vi.fn().mockResolvedValue(0);
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: TxLike) => Promise<unknown>
      ) =>
        fn({
          venue: { create: venueCreate },
          venueMembership: { create: membershipCreate, count: membershipCount },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      const result = await venueService.create(
        { name: "Test Venue", slug: "test-venue", ianaTimezone: "America/Los_Angeles" },
        "auth0|owner-1"
      );

      expect(membershipCount).toHaveBeenCalledWith({ where: { userSub: "auth0|owner-1" } });

      expect(result.id).toBe("venue-1");
      expect(venueCreate).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ name: "Test Venue" }) })
      );
      expect(membershipCreate).toHaveBeenCalledWith({
        data: { userSub: "auth0|owner-1", venueId: "venue-1", role: "owner" },
      });
      // Seeding path runs inside the transaction, not the direct create.
      expect(prisma.venue.create).not.toHaveBeenCalled();
    });

    it("re-checks membership INSIDE the transaction and refuses a non-admin who gained one", async () => {
      // The preHandler guard reads membership outside the transaction that
      // establishes it, so two concurrent bootstraps can both pass it. This
      // re-check is the authority.
      const venueCreate = vi.fn();
      const membershipCreate = vi.fn();
      const membershipCount = vi
        .fn()
        .mockResolvedValueOnce(1) // holds a membership
        .mockResolvedValueOnce(0); // none of them owner or manager
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: TxLike) => Promise<unknown>
      ) =>
        fn({
          venue: { create: venueCreate },
          venueMembership: { create: membershipCreate, count: membershipCount },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      await expect(
        venueService.create(
          { name: "Second Venue", slug: "second", ianaTimezone: "UTC" },
          "auth0|raced",
          { isAdmin: false }
        )
      ).rejects.toBeInstanceOf(VenueBootstrapForbiddenError);

      expect(membershipCount).toHaveBeenCalledWith({ where: { userSub: "auth0|raced" } });
      expect(membershipCount).toHaveBeenCalledWith({
        where: { userSub: "auth0|raced", role: { in: ["owner", "manager"] } },
      });
      expect(venueCreate).not.toHaveBeenCalled();
      expect(membershipCreate).not.toHaveBeenCalled();
    });

    it("admits a non-admin who already owns or manages a venue and seeds them as owner of the new one (#10445)", async () => {
      const created = makePrismaVenue();
      const venueCreate = vi.fn().mockResolvedValue(created);
      const membershipCreate = vi.fn().mockResolvedValue({
        id: "vm-second",
        userSub: "auth0|group-owner",
        venueId: "venue-1",
        role: "owner",
        createdAt: NOW,
        updatedAt: NOW,
      });
      const membershipCount = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(1);
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: TxLike) => Promise<unknown>
      ) =>
        fn({
          venue: { create: venueCreate },
          venueMembership: { create: membershipCreate, count: membershipCount },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      await venueService.create(
        { name: "Second Venue", slug: "second", ianaTimezone: "UTC" },
        "auth0|group-owner",
        { isAdmin: false }
      );

      expect(venueCreate).toHaveBeenCalled();
      expect(membershipCreate).toHaveBeenCalledWith({
        data: { userSub: "auth0|group-owner", venueId: "venue-1", role: "owner" },
      });
    });

    describe("per-account venue cap (#10445)", () => {
      function runWithOwnerCount(ownerCount: number, isAdmin: boolean) {
        const venueCreate = vi.fn().mockResolvedValue(makePrismaVenue());
        const membershipCreate = vi.fn().mockResolvedValue({
          id: "vm",
          userSub: "auth0|multi",
          venueId: "venue-1",
          role: "owner",
          createdAt: NOW,
          updatedAt: NOW,
        });
        // existing memberships, owner/manager memberships, owner memberships
        const membershipCount = vi
          .fn()
          .mockResolvedValueOnce(ownerCount)
          .mockResolvedValueOnce(ownerCount)
          .mockResolvedValueOnce(ownerCount);
        vi.mocked(prisma.$transaction).mockImplementationOnce((async (
          fn: (tx: TxLike) => Promise<unknown>
        ) =>
          fn({
            venue: { create: venueCreate },
            venueMembership: { create: membershipCreate, count: membershipCount },
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: makeTxExecuteRaw(),
          })) as never);
        const result = venueService.create(
          { name: "Nth Venue", slug: "nth", ianaTimezone: "UTC" },
          "auth0|multi",
          { isAdmin }
        );
        return { result, venueCreate, membershipCount };
      }

      it("allows the venue that brings a non-admin to the cap", async () => {
        const { result, venueCreate, membershipCount } = runWithOwnerCount(
          MAX_VENUES_PER_ACCOUNT - 1,
          false
        );
        await expect(result).resolves.toBeDefined();
        expect(venueCreate).toHaveBeenCalled();
        expect(membershipCount).toHaveBeenCalledWith({
          where: { userSub: "auth0|multi", role: "owner" },
        });
      });

      it("refuses a non-admin already at the cap, inside the transaction", async () => {
        const { result, venueCreate } = runWithOwnerCount(MAX_VENUES_PER_ACCOUNT, false);
        await expect(result).rejects.toBeInstanceOf(VenueCapReachedError);
        expect(venueCreate).not.toHaveBeenCalled();
      });

      it("does not apply the cap to a platform admin", async () => {
        const { result, venueCreate } = runWithOwnerCount(MAX_VENUES_PER_ACCOUNT + 5, true);
        await expect(result).resolves.toBeDefined();
        expect(venueCreate).toHaveBeenCalled();
      });
    });

    it("admits a non-admin whose membership count is still zero at commit time", async () => {
      const created = makePrismaVenue();
      const venueCreate = vi.fn().mockResolvedValue(created);
      const membershipCreate = vi.fn().mockResolvedValue({
        id: "vm-seeded",
        userSub: "auth0|owner",
        venueId: "venue-1",
        role: "owner",
        createdAt: NOW,
        updatedAt: NOW,
      });
      const membershipCount = vi.fn().mockResolvedValue(0);
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: TxLike) => Promise<unknown>
      ) =>
        fn({
          venue: { create: venueCreate },
          venueMembership: { create: membershipCreate, count: membershipCount },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      const result = await venueService.create(
        { name: "First Venue", slug: "first", ianaTimezone: "UTC" },
        "auth0|brand-new",
        { isAdmin: false }
      );

      expect(result.id).toBe("venue-1");
      expect(membershipCount).toHaveBeenCalledTimes(1);
      expect(membershipCreate).toHaveBeenCalled();
    });

    it("skips the re-check entirely for an admin", async () => {
      const created = makePrismaVenue();
      const membershipCount = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: TxLike) => Promise<unknown>
      ) =>
        fn({
          venue: { create: vi.fn().mockResolvedValue(created) },
          venueMembership: {
            create: vi.fn().mockResolvedValue({
              id: "vm-seeded",
              userSub: "auth0|owner",
              venueId: "venue-1",
              role: "owner",
              createdAt: NOW,
              updatedAt: NOW,
            }),
            count: membershipCount,
          },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      await venueService.create(
        { name: "Nth Venue", slug: "nth", ianaTimezone: "UTC" },
        "auth0|admin",
        { isAdmin: true }
      );

      // Admins may hold many venues; the bootstrap invariant does not apply.
      expect(membershipCount).not.toHaveBeenCalled();
    });

    it("runs the bootstrap transaction at Serializable isolation", async () => {
      // READ COMMITTED lets two concurrent bootstraps each see zero memberships
      // and both commit, which the in-transaction re-check alone cannot prevent.
      const created = makePrismaVenue();
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: TxLike) => Promise<unknown>
      ) =>
        fn({
          venue: { create: vi.fn().mockResolvedValue(created) },
          venueMembership: {
            create: vi.fn().mockResolvedValue({
              id: "vm-seeded",
              userSub: "auth0|owner",
              venueId: "venue-1",
              role: "owner",
              createdAt: NOW,
              updatedAt: NOW,
            }),
            count: vi.fn().mockResolvedValue(0),
          },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      await venueService.create(
        { name: "First Venue", slug: "first", ianaTimezone: "UTC" },
        "auth0|brand-new",
        { isAdmin: false }
      );

      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ isolationLevel: "Serializable" })
      );
    });

    it("does not seed membership when ownerSub is omitted", async () => {
      // ADR-026 §3.3 item 8 / #5369 PR 7: this branch now opens its own
      // `prisma.$transaction` too (to set `app.venue_id` before the insert),
      // so the distinguishing behavior is no membership seeding, not "no
      // transaction" — see `mockTransactionOnce` above.
      const venueCreate = vi.fn().mockResolvedValue(makePrismaVenue());
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: TxLike) => Promise<unknown>
      ) =>
        fn({
          venue: { create: venueCreate },
          venueMembership: { create: vi.fn(), count: vi.fn() },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      await venueService.create({ name: "Venue", slug: "venue", ianaTimezone: "UTC" });

      expect(prisma.venueMembership.create).not.toHaveBeenCalled();
    });
  });

  describe("update", () => {
    it("updates name", async () => {
      vi.mocked(prisma.venue.update).mockResolvedValueOnce(
        makePrismaVenue({ name: "New Name" }) as never
      );

      const result = await venueService.update("venue-1", { name: "New Name" });

      expect(result!.name).toBe("New Name");
    });

    it("persists guestTableChoice and returns it", async () => {
      vi.mocked(prisma.venue.update).mockResolvedValueOnce(
        makePrismaVenue({ guestTableChoice: true }) as never
      );

      const result = await venueService.update("venue-1", { guestTableChoice: true });

      expect(prisma.venue.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ guestTableChoice: true }) })
      );
      expect(result!.guestTableChoice).toBe(true);
    });

    it("merges top-level autoWinBackEnabled into stored settings without clobbering theme, profile, experiences, or tonightNote (#12879)", async () => {
      const storedSettings = {
        theme: { accent: "#123456", accentHover: "#234567", source: "manual" },
        experiences: [{ id: "chef", name: "Chef's Counter", prepayCents: 12000, active: true }],
        tonightNote: "Patio closed for rain.",
      };
      const txFindUnique = vi.fn().mockResolvedValue({ settings: storedSettings });
      const txUpdate = vi.fn().mockResolvedValue(
        makePrismaVenue({
          settings: { ...storedSettings, autoWinBackEnabled: true },
        })
      );
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: unknown) => Promise<unknown>
      ) =>
        fn({
          venue: { findUnique: txFindUnique, update: txUpdate },
          $queryRaw: vi.fn().mockResolvedValue([{ id: "venue-1" }]),
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      const result = await venueService.update("venue-1", { autoWinBackEnabled: true });

      expect(txFindUnique).toHaveBeenCalledWith({
        where: { id: "venue-1" },
        select: { settings: true },
      });
      expect(txUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "venue-1" },
          data: expect.objectContaining({
            settings: { ...storedSettings, autoWinBackEnabled: true },
          }),
        })
      );
      expect(result?.settings).toEqual({ ...storedSettings, autoWinBackEnabled: true });
    });

    it("merges top-level guestBotEnabled into stored settings without clobbering sibling keys (#12949)", async () => {
      const storedSettings = {
        theme: { accent: "#123456", accentHover: "#234567", source: "manual" },
        experiences: [{ id: "chef", name: "Chef's Counter", prepayCents: 12000, active: true }],
        tonightNote: "Patio closed for rain.",
      };
      const txFindUnique = vi.fn().mockResolvedValue({ settings: storedSettings });
      const txUpdate = vi.fn().mockResolvedValue(
        makePrismaVenue({
          settings: { ...storedSettings, guestBotEnabled: true },
        })
      );
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: unknown) => Promise<unknown>
      ) =>
        fn({
          venue: { findUnique: txFindUnique, update: txUpdate },
          $queryRaw: vi.fn().mockResolvedValue([{ id: "venue-1" }]),
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      const result = await venueService.update("venue-1", { guestBotEnabled: true });

      expect(txFindUnique).toHaveBeenCalledWith({
        where: { id: "venue-1" },
        select: { settings: true },
      });
      expect(txUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "venue-1" },
          data: expect.objectContaining({
            settings: { ...storedSettings, guestBotEnabled: true },
          }),
        })
      );
      expect(result?.settings).toEqual({ ...storedSettings, guestBotEnabled: true });
    });

    it("locks FOR UPDATE, merges settingsPatch into stored settings, and deletes null keys", async () => {
      const storedSettings = {
        theme: { accent: "#123456", accentHover: "#234567", source: "manual" },
        tonightNote: "Patio closed for rain.",
        maxPartySize: 8,
      };
      const expectedSettings = {
        theme: { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" },
        maxPartySize: 8,
      };
      const callOrder: string[] = [];
      const txQueryRaw = vi.fn().mockImplementation(async () => {
        callOrder.push("lock");
        return [{ id: "venue-1" }];
      });
      const txFindUnique = vi.fn().mockImplementation(async () => {
        callOrder.push("read");
        return { settings: storedSettings };
      });
      const txUpdate = vi.fn().mockImplementation(async () => {
        callOrder.push("update");
        return makePrismaVenue({ settings: expectedSettings });
      });
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: unknown) => Promise<unknown>
      ) =>
        fn({
          venue: { findUnique: txFindUnique, update: txUpdate },
          $queryRaw: txQueryRaw,
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      const result = await venueService.update("venue-1", {
        settingsPatch: {
          theme: { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" },
          tonightNote: null,
        },
      });

      expect(callOrder).toEqual(["lock", "read", "update"]);
      const rawArgs = txQueryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      expect(rawArgs[0].join("?")).toContain("FOR UPDATE");
      expect(rawArgs[1]).toBe("venue-1");
      expect(txUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "venue-1" },
          data: expect.objectContaining({ settings: expectedSettings }),
        })
      );
      expect(result?.settings).toEqual(expectedSettings);
    });

    it("ignores undefined values and prototype-pollution keys and handles null stored settings", async () => {
      const txFindUnique = vi.fn().mockResolvedValue({ settings: null });
      const txUpdate = vi
        .fn()
        .mockResolvedValue(makePrismaVenue({ settings: { maxPartySize: 6 } }));
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: unknown) => Promise<unknown>
      ) =>
        fn({
          venue: { findUnique: txFindUnique, update: txUpdate },
          $queryRaw: vi.fn().mockResolvedValue([{ id: "venue-1" }]),
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      const patch = JSON.parse(
        '{"maxPartySize":6,"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":1}}'
      ) as Record<string, unknown>;
      patch.ignoredKey = undefined;

      await venueService.update("venue-1", { settingsPatch: patch });
      const savedSettings = txUpdate.mock.calls[0]?.[0].data.settings as Record<string, unknown>;
      expect(savedSettings).toEqual({ maxPartySize: 6 });
      expect(Object.getPrototypeOf(savedSettings)).toBe(Object.prototype);
      expect(Object.prototype.hasOwnProperty.call(savedSettings, "constructor")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(savedSettings, "prototype")).toBe(false);
    });

    it("returns null when the venue disappears before the settingsPatch update", async () => {
      const txUpdate = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: unknown) => Promise<unknown>
      ) =>
        fn({
          venue: { findUnique: vi.fn().mockResolvedValue(null), update: txUpdate },
          $queryRaw: vi.fn().mockResolvedValue([]),
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: makeTxExecuteRaw(),
        })) as never);

      expect(await venueService.update("venue-1", { settingsPatch: { maxPartySize: 6 } })).toBe(
        null
      );
      expect(txUpdate).not.toHaveBeenCalled();
    });

    it("persists and maps deposit & cancellation policy fields (#12867)", async () => {
      vi.mocked(prisma.venue.update).mockResolvedValueOnce(
        makePrismaVenue({
          depositEnabled: true,
          depositType: "per_person",
          depositAmountCents: 2500,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        }) as never
      );

      const result = await venueService.update("venue-1", {
        depositEnabled: true,
        depositType: "per_person",
        depositAmountCents: 2500,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      });

      expect(prisma.venue.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "venue-1" },
          data: expect.objectContaining({
            depositEnabled: true,
            depositType: "per_person",
            depositAmountCents: 2500,
            freeCancellationHours: 24,
            lateCancellationFeePercent: 50,
            noShowFeePercent: 100,
          }),
        })
      );
      expect(result).toMatchObject({
        depositEnabled: true,
        depositType: "per_person",
        depositAmountCents: 2500,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      });
    });

    it("disconnects venueGroup when set to null", async () => {
      vi.mocked(prisma.venue.update).mockResolvedValueOnce(
        makePrismaVenue({ venueGroupId: null, venueGroup: null }) as never
      );

      await venueService.update("venue-1", { venueGroupId: null });

      expect(prisma.venue.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            venueGroup: { disconnect: true },
          }),
        })
      );
    });

    it("connects venueGroup when set to a value", async () => {
      vi.mocked(prisma.venue.update).mockResolvedValueOnce(makePrismaVenue() as never);

      await venueService.update("venue-1", { venueGroupId: "group-2" });

      expect(prisma.venue.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            venueGroup: { connect: { id: "group-2" } },
          }),
        })
      );
    });

    it("returns null for P2025", async () => {
      vi.mocked(prisma.venue.update).mockRejectedValueOnce({ code: "P2025" } as never);

      expect(await venueService.update("missing", { name: "X" })).toBeNull();
    });
  });

  describe("delete", () => {
    interface DeleteTx {
      table: { deleteMany: Mock };
      floorPlanSection: { deleteMany: Mock };
      floorPlan: { deleteMany: Mock };
      venue: { delete: Mock };
      $executeRaw: Mock;
      $executeRawUnsafe: Mock;
    }

    /** Runs delete() inside a fake interactive transaction and returns its spies in call order. */
    function mockDeleteTransaction(venueDelete: Mock = vi.fn().mockResolvedValue(undefined)) {
      const calls: string[] = [];
      const record = (name: string) => vi.fn(async () => void calls.push(name));
      const tx: DeleteTx = {
        table: { deleteMany: record("tables") },
        floorPlanSection: { deleteMany: record("sections") },
        floorPlan: { deleteMany: record("floorPlans") },
        venue: {
          delete: vi.fn(async (args: unknown) => {
            calls.push("venue");
            return venueDelete(args);
          }),
        },
        $executeRaw: makeTxExecuteRaw(),
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
      };
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (tx: DeleteTx) => Promise<unknown>
      ) => fn(tx)) as never);
      return { tx, calls };
    }

    function mockDeleteTransactionRejecting(error: unknown): void {
      vi.mocked(prisma.$transaction).mockRejectedValueOnce(error as never);
    }

    beforeEach(() => {
      vi.mocked(prisma.$transaction).mockReset();
    });

    it("returns 'deleted' on success", async () => {
      mockDeleteTransaction();

      expect(await venueService.delete("venue-1")).toBe("deleted");
    });

    it("removes the venue's tables, sections and floor plans before the venue itself (#8425)", async () => {
      // The active onboarding floor plan cannot be deleted on its own, so the
      // venue delete has to take it (and its tables) down, children first.
      const { tx, calls } = mockDeleteTransaction();

      await venueService.delete("venue-1");

      expect(calls).toEqual(["tables", "sections", "floorPlans", "venue"]);
      expect(tx.table.deleteMany).toHaveBeenCalledWith({
        where: { OR: [{ venueId: "venue-1" }, { floorPlan: { venueId: "venue-1" } }] },
      });
      expect(tx.floorPlanSection.deleteMany).toHaveBeenCalledWith({
        where: { venueId: "venue-1" },
      });
      expect(tx.floorPlan.deleteMany).toHaveBeenCalledWith({ where: { venueId: "venue-1" } });
      expect(tx.venue.delete).toHaveBeenCalledWith({ where: { id: "venue-1" } });
    });

    it("returns 'not_found' for P2025", async () => {
      mockDeleteTransaction(vi.fn().mockRejectedValue({ code: "P2025" }));

      expect(await venueService.delete("missing")).toBe("not_found");
    });

    it("returns 'has_dependents' for P2003 (a booked table, Guest or Menu still points at the venue)", async () => {
      mockDeleteTransactionRejecting({ code: "P2003" });

      expect(await venueService.delete("venue-with-guests")).toBe("has_dependents");
    });

    it("rethrows any other error", async () => {
      mockDeleteTransactionRejecting(new Error("connection reset"));

      await expect(venueService.delete("venue-1")).rejects.toThrow("connection reset");
    });
  });
});
