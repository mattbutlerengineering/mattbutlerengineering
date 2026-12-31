import { createHash } from "node:crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";

const tx = {
  $executeRawUnsafe: vi.fn(),
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
  eventProposal: { findFirst: vi.fn() },
  table: { findMany: vi.fn() },
  reservation: { findFirst: vi.fn().mockResolvedValue(null) },
  floorPlan: { findFirst: vi.fn() },
};

vi.mock("./database.js", () => ({
  prisma: { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) },
}));
vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));

import { getProposalPublicView } from "./public-proposal.js";

const NOW = new Date("2026-12-13T12:00:00Z");
const TOKEN = "A".repeat(43);
const HASH = createHash("sha256").update(TOKEN).digest("hex");

function proposal(over: Record<string, unknown> = {}) {
  return {
    tokenHash: HASH,
    venueId: "v1",
    status: "SENT",
    expiresAt: new Date("2026-12-20T12:00:00Z"),
    arrangement: { tableIds: ["t1", "t2"] },
    seatCount: 16,
    startTime: "18:00",
    endTime: "22:00",
    pricePerHeadCents: 9000,
    minimumSpendCents: null,
    depositCents: 50_000,
    request: {
      requestedDate: new Date("2027-01-15T00:00:00Z"),
      startTime: "17:30",
      endTime: "21:30",
      guestName: "Jane Doe",
      guestEmail: "jane@example.com",
      notes: "internal",
    },
    venue: { name: "The Oak Table", slug: "the-oak-table", currencyCode: "USD" },
    ...over,
  };
}

const tables = [
  { id: "t1", name: "T1", capacity: 8, floorPlanId: "fp1", shapeMetadata: { x: 1, y: 2 } },
  { id: "t2", name: "T2", capacity: 8, floorPlanId: "fp1", shapeMetadata: { x: 3, y: 4 } },
];

describe("getProposalPublicView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.$queryRaw.mockResolvedValue([{ app_resolve_proposal_venue_id: "v1" }]);
    tx.eventProposal.findFirst.mockResolvedValue(proposal());
    tx.table.findMany.mockResolvedValue(tables);
    tx.floorPlan.findFirst.mockResolvedValue({
      id: "fp1",
      name: "Main",
      layoutJson: { width: 800, height: 600 },
      venueId: "v1",
    });
  });

  it("returns the allow-listed view with no owner-only data", async () => {
    const result = await getProposalPublicView(TOKEN, NOW);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(Object.keys(result.view).sort()).toEqual([
      "arrangement",
      "date",
      "depositCents",
      "endTime",
      "floorPlan",
      "minimumSpendCents",
      "pricePerHeadCents",
      "seatCount",
      "startTime",
      "status",
      "tables",
      "venue",
    ]);
    expect(result.view.date).toBe("2027-01-15");
    expect(result.view.startTime).toBe("18:00");
    expect(result.view.endTime).toBe("22:00");
    expect(result.view.venue).toEqual({
      name: "The Oak Table",
      slug: "the-oak-table",
      currencyCode: "USD",
    });
    expect(result.view.status).toBe("SENT");
    expect(JSON.stringify(result.view)).not.toMatch(/jane|internal|tokenHash/i);
  });

  it("includes the venue cancellation policy when configured (#15402)", async () => {
    const stored = proposal();
    tx.eventProposal.findFirst.mockResolvedValue({
      ...stored,
      venue: {
        ...stored.venue,
        freeCancellationHours: 48,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      },
    });
    const result = await getProposalPublicView(TOKEN, NOW);
    expect(result).toMatchObject({
      kind: "ok",
      view: {
        venue: {
          cancellationPolicy: {
            freeCancellationHours: 48,
            lateCancellationFeePercent: 50,
            noShowFeePercent: 100,
          },
        },
      },
    });
  });

  it("asks for no deposit in a currency we do not charge (#15104)", async () => {
    const stored = proposal();
    tx.eventProposal.findFirst.mockResolvedValue({
      ...stored,
      venue: { ...stored.venue, currencyCode: "KWD" },
    });
    const result = await getProposalPublicView(TOKEN, NOW);
    expect(result).toMatchObject({ kind: "ok", view: { depositCents: 0 } });

    tx.eventProposal.findFirst.mockResolvedValue({
      ...stored,
      status: "ACCEPTED",
      venue: { ...stored.venue, currencyCode: "KWD" },
    });
    const paid = await getProposalPublicView(TOKEN, NOW);
    expect(paid).toMatchObject({ kind: "ok", view: { depositCents: 50_000 } });
  });

  it("looks the proposal up by the token hash, scoped to the resolved venue", async () => {
    await getProposalPublicView(TOKEN, NOW);
    expect(tx.eventProposal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tokenHash: HASH, venueId: "v1" } })
    );
    expect(tx.table.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["t1", "t2"] }, venueId: "v1" } })
    );
  });

  it.each([[""], ["short"], ["has spaces and !! symbols"], ["a".repeat(200)]])(
    "treats malformed token %j as missing without touching the database",
    async (token) => {
      expect(await getProposalPublicView(token, NOW)).toEqual({ kind: "missing" });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    }
  );

  it("is missing when no venue owns the token", async () => {
    tx.$queryRaw.mockResolvedValue([{ app_resolve_proposal_venue_id: null }]);
    expect(await getProposalPublicView(TOKEN, NOW)).toEqual({ kind: "missing" });
    expect(tx.eventProposal.findFirst).not.toHaveBeenCalled();
  });

  it("is missing when the row is not found inside the resolved venue", async () => {
    tx.eventProposal.findFirst.mockResolvedValue(null);
    expect(await getProposalPublicView(TOKEN, NOW)).toEqual({ kind: "missing" });
  });

  it("is missing when the stored hash does not match the presented token", async () => {
    tx.eventProposal.findFirst.mockResolvedValue(proposal({ tokenHash: "0".repeat(64) }));
    expect(await getProposalPublicView(TOKEN, NOW)).toEqual({ kind: "missing" });
  });

  it("reports EXPIRED once a sent link is past its expiry, with no arrangement", async () => {
    tx.eventProposal.findFirst.mockResolvedValue(
      proposal({ expiresAt: new Date("2026-12-13T11:00:00Z") })
    );
    const result = await getProposalPublicView(TOKEN, NOW);
    expect(result.kind === "ok" && result.view.status).toBe("EXPIRED");
    expect(result.kind === "ok" && result.view.tables).toEqual([]);
    expect(result.kind === "ok" && result.view.floorPlan).toBeNull();
  });

  it("reports EXPIRED once the event has started, though the link has days left", async () => {
    const venue = { name: "O", slug: "o", currencyCode: "USD", ianaTimezone: "America/New_York" };
    const request = { ...proposal().request, requestedDate: new Date("2026-12-12T00:00:00Z") };
    tx.eventProposal.findFirst.mockResolvedValue(proposal({ venue, request }));
    const statusAt = async (now: string) => {
      const result = await getProposalPublicView(TOKEN, new Date(now));
      return result.kind === "ok" ? result.view.status : result.kind;
    };

    // 18:00 in New York is 23:00Z.
    expect(await statusAt("2026-12-12T22:59:00Z")).toBe("SENT");
    expect(await statusAt("2026-12-12T23:00:00Z")).toBe("EXPIRED");
  });

  it("stays open for a guest whose payment is settling as the event starts", async () => {
    const now = new Date("2026-12-12T23:00:05Z");
    const venue = { name: "O", slug: "o", currencyCode: "USD", ianaTimezone: "America/New_York" };
    const request = { ...proposal().request, requestedDate: new Date("2026-12-12T00:00:00Z") };
    tx.eventProposal.findFirst.mockResolvedValue(proposal({ venue, request, eventId: "evt_1" }));
    tx.reservation.findFirst.mockResolvedValueOnce({ id: "r1" });

    const result = await getProposalPublicView(TOKEN, now);

    expect(result.kind === "ok" && result.view.status).toBe("SENT");
    expect(tx.reservation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          venueId: "v1",
          eventId: "evt_1",
          status: "PENDING",
          createdAt: { gt: new Date("2026-12-12T22:45:05Z") },
        },
      })
    );
  });

  it("without a start time, stays open until the assumed evening service ends", async () => {
    const venue = { name: "O", slug: "o", currencyCode: "USD", ianaTimezone: "UTC" };
    const request = {
      requestedDate: new Date("2026-12-12T00:00:00Z"),
      startTime: null,
      endTime: null,
    };
    tx.eventProposal.findFirst.mockResolvedValue(
      proposal({ venue, request, startTime: null, endTime: null })
    );
    const statusAt = async (now: string) => {
      const result = await getProposalPublicView(TOKEN, new Date(now));
      return result.kind === "ok" ? result.view.status : result.kind;
    };

    expect(await statusAt("2026-12-12T22:59:00Z")).toBe("SENT");
    expect(await statusAt("2026-12-12T23:00:00Z")).toBe("EXPIRED");
  });

  it("keeps ACCEPTED as accepted even past the link expiry", async () => {
    tx.eventProposal.findFirst.mockResolvedValue(
      proposal({ status: "ACCEPTED", expiresAt: new Date("2026-12-13T11:00:00Z") })
    );
    const result = await getProposalPublicView(TOKEN, NOW);
    expect(result.kind === "ok" && result.view.status).toBe("ACCEPTED");
  });

  it("never mixes proposal.startTime with request.endTime when proposal.endTime is null", async () => {
    tx.eventProposal.findFirst.mockResolvedValue(proposal({ startTime: "19:00", endTime: null }));
    const result = await getProposalPublicView(TOKEN, NOW);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.view.startTime).toBe("19:00");
    expect(result.view.endTime).toBeNull();
  });

  it("returns the venue's public address and phone, and no other settings data (#15172, #15403)", async () => {
    const address = {
      line1: "120 Dock Street",
      city: "Brooklyn",
      region: "NY",
      postalCode: "11201",
      country: "US",
    };
    tx.eventProposal.findFirst.mockResolvedValue(
      proposal({
        venue: {
          name: "The Oak Table",
          slug: "the-oak-table",
          currencyCode: "USD",
          settings: {
            profile: { address, ownerCell: "+15550100" },
            tonightNote: "Side door is open",
            phone: "555 0142",
          },
        },
      })
    );
    const result = await getProposalPublicView(TOKEN, NOW);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.view.venue).toEqual({
      name: "The Oak Table",
      slug: "the-oak-table",
      currencyCode: "USD",
      address,
      phone: "555 0142",
    });
  });

  it.each([5550142, "   ", null])(
    "leaves out a stored phone that is not a usable string: %j (#15403)",
    async (phone) => {
      tx.eventProposal.findFirst.mockResolvedValue(
        proposal({
          venue: {
            name: "The Oak Table",
            slug: "the-oak-table",
            currencyCode: "USD",
            settings: { phone },
          },
        })
      );
      const result = await getProposalPublicView(TOKEN, NOW);
      if (result.kind !== "ok") throw new Error(result.kind);
      expect(result.view.venue).not.toHaveProperty("phone");
    }
  );

  it("projects a valid venue theme and strips undeclared keys (#12872)", async () => {
    const validTheme = { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" };
    tx.eventProposal.findFirst.mockResolvedValue(
      proposal({
        venue: {
          name: "The Oak Table",
          slug: "the-oak-table",
          currencyCode: "USD",
          settings: {
            theme: { ...validTheme, internalSecret: "staff-only" },
            ownerNotificationEmail: "owner@example.com",
          },
        },
      })
    );
    const result = await getProposalPublicView(TOKEN, NOW);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.view.venue.theme).toEqual(validTheme);
    expect(JSON.stringify(result.view)).not.toMatch(/internalSecret|owner@example\.com/);
  });

  it("omits venue.theme when settings.theme is invalid (#12872)", async () => {
    tx.eventProposal.findFirst.mockResolvedValue(
      proposal({
        venue: {
          name: "The Oak Table",
          slug: "the-oak-table",
          currencyCode: "USD",
          settings: {
            theme: { accent: "not-a-hex", source: "manual" },
          },
        },
      })
    );
    const result = await getProposalPublicView(TOKEN, NOW);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.view.venue.theme).toBeUndefined();
  });
});
