import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/index.js";
import {
  assembleRecoveryEvidence,
  createRecoveryCaseService,
  summarizeFeedbackForRecoveryCase,
} from "./recovery-case.js";

const { loadHours } = vi.hoisted(() => ({ loadHours: vi.fn() }));
vi.mock("./current-service-day.js", () => ({ loadHours }));
beforeEach(() => loadHours.mockResolvedValue(null));

const NOW = new Date("2026-12-25T04:00:00.000Z");

const BASE_RESERVATION = {
  id: "res_1",
  date: new Date("2026-12-24T00:00:00.000Z"),
  startTime: new Date("2026-12-25T02:00:00.000Z"), // 18:00 PST on Dec 24
  endTime: new Date("2026-12-25T03:30:00.000Z"), // 19:30 PST on Dec 24
  partySize: 4,
  status: "COMPLETED",
  tableId: "tbl_1",
  source: "direct",
  guestPhone: "+15551234567",
  cancellationReason: null,
  cancellationNote: null,
  overrideReason: "VIP regular",
  overrideLimits: ["pacing"],
  table: { name: "T12" },
  venue: { ianaTimezone: "America/Los_Angeles" },
  deposit: {
    id: "dep_1",
    amountCents: 5000,
    currency: "usd",
    status: "applied",
    forfeitOrigin: null,
    upgradeFeeCents: null,
    upgradeFeeChargedCents: null,
    upgradeFeeCheckedAt: null,
    refundOwedCents: null,
    refundSettledCents: null,
    refundRetriedAt: null,
    feeAmountCents: null,
    refundAmountCents: null,
    postCaptureRefundCents: null,
    heldAt: new Date("2026-12-24T00:00:00.000Z"),
    appliedAt: new Date("2026-12-25T03:40:00.000Z"),
    refundedAt: null,
    forfeitedAt: null,
    uncollectableAt: null,
  },
};

function makeFakeClient(opts: {
  reservation?: unknown;
  reservationEvents?: unknown[];
  tableEvents?: unknown[];
  waitlistEntries?: unknown[];
  feedback?: unknown;
  cases?: Array<Record<string, unknown>>;
  updateCount?: number;
}) {
  const cases = opts.cases ?? [];
  const createdCases: Array<Record<string, unknown>> = [];
  const tx = {
    reservation: {
      findFirst: vi.fn(async () => opts.reservation ?? null),
    },
    reservationEvent: {
      findMany: vi.fn(async () => opts.reservationEvents ?? []),
    },
    tableEvent: {
      findMany: vi.fn(async () => opts.tableEvents ?? []),
    },
    waitlistEntry: {
      findMany: vi.fn(async ({ where }: { where: { guestPhone?: string } }) =>
        (opts.waitlistEntries ?? []).filter(
          (e) => !where.guestPhone || (e as { guestPhone: string }).guestPhone === where.guestPhone
        )
      ),
    },
    venue: {
      findUnique: vi.fn(async () => ({
        settings: {
          profile: {
            address: {
              line1: "1 Main St",
              city: "Los Angeles",
              region: "CA",
              postalCode: "90001",
              country: "US",
            },
          },
        },
      })),
    },
    guestFeedback: {
      findUnique: vi.fn(async () => opts.feedback ?? null),
    },
    recoveryCase: {
      findMany: vi.fn(async () => cases),
      findFirst: vi.fn(async ({ where }: { where: { id: string; venueId: string } }) => {
        return cases.find((c) => c.id === where.id && c.venueId === where.venueId) ?? null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: "rc_new",
          resolutionNote: null,
          resolvedBySub: null,
          resolvedAt: null,
          createdAt: NOW,
          updatedAt: NOW,
          ...data,
        };
        createdCases.push(row);
        cases.push(row);
        return row;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; venueId: string; status?: { notIn: string[] } };
          data: Record<string, unknown>;
        }) => {
          if (opts.updateCount === 0) return { count: 0 };
          const idx = cases.findIndex(
            (c) =>
              c.id === where.id &&
              c.venueId === where.venueId &&
              (!where.status?.notIn || !where.status.notIn.includes(String(c.status)))
          );
          if (idx === -1) return { count: 0 };
          cases[idx] = { ...cases[idx], ...data, updatedAt: NOW };
          return { count: 1 };
        }
      ),
    },
    $executeRaw: vi.fn(async () => 1),
    $executeRawUnsafe: vi.fn(async () => 1),
  };
  const client = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  } as unknown as PrismaClient;
  return { client, tx, createdCases };
}

describe("summarizeFeedbackForRecoveryCase", () => {
  it("prefers trimmed comment, falls back to tags, then rating only, and truncates to max", () => {
    expect(summarizeFeedbackForRecoveryCase({ rating: 2, comment: "  Slow service  " })).toBe(
      "2-star feedback: Slow service"
    );
    expect(summarizeFeedbackForRecoveryCase({ rating: 1, tags: ["wait", "food"] })).toBe(
      "1-star feedback (wait, food)"
    );
    expect(summarizeFeedbackForRecoveryCase({ rating: 3 })).toBe("3-star feedback");
    const long = summarizeFeedbackForRecoveryCase({ rating: 1, comment: "x".repeat(600) });
    expect(long.length).toBe(500);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("assembleRecoveryEvidence", () => {
  it("joins reservation, events, table timing deltas, same-day waitlist, deposit, and feedback without PII", async () => {
    const { tx } = makeFakeClient({
      reservation: BASE_RESERVATION,
      reservationEvents: [
        {
          id: "re_1",
          kind: "created",
          actorType: "guest",
          actedVia: null,
          fromState: null,
          toState: { status: "CONFIRMED" },
          createdAt: new Date("2026-12-20T10:00:00.000Z"),
        },
      ],
      tableEvents: [
        {
          id: "te_1",
          tableId: "tbl_1",
          fromStatus: "AVAILABLE",
          toStatus: "OCCUPIED",
          actorType: "staff",
          actedVia: null,
          createdAt: new Date("2026-12-25T02:25:00.000Z"), // 25 min late
        },
        {
          id: "te_2",
          tableId: "tbl_1",
          fromStatus: "OCCUPIED",
          toStatus: "DIRTY",
          actorType: "staff",
          actedVia: "agent",
          createdAt: new Date("2026-12-25T03:50:00.000Z"), // 20 min past scheduled end, 85 min dining
        },
      ],
      waitlistEntries: [
        {
          id: "wl_same_day",
          guestPhone: "+15551234567",
          status: "seated",
          partySize: 4,
          position: 2,
          estimatedWaitMinutes: 20,
          notifiedAt: new Date("2026-12-25T02:15:00.000Z"),
          expiresAt: null,
          createdAt: new Date("2026-12-25T01:55:00.000Z"), // Dec 24 17:55 PST -> matches!
        },
        {
          id: "wl_prev_day",
          guestPhone: "+15551234567",
          status: "expired",
          partySize: 4,
          position: 1,
          estimatedWaitMinutes: 15,
          notifiedAt: null,
          expiresAt: null,
          createdAt: new Date("2026-12-24T05:00:00.000Z"), // Dec 23 21:00 PST -> excluded!
        },
      ],
      feedback: {
        id: "fb_1",
        rating: 2,
        tags: ["wait"],
        comment: "Waited 25 minutes",
        submittedAt: new Date("2026-12-25T04:00:00.000Z"),
      },
    });

    const result = await assembleRecoveryEvidence(tx as never, {
      venueId: "venue_a",
      reservationId: "res_1",
      now: NOW,
    });

    expect(result.reservationFound).toBe(true);
    expect(result.snapshot.timing).toEqual({
      scheduledStartTime: "2026-12-25T02:00:00.000Z",
      scheduledEndTime: "2026-12-25T03:30:00.000Z",
      seatedAt: "2026-12-25T02:25:00.000Z",
      departedAt: "2026-12-25T03:50:00.000Z",
      seatedDelayMinutes: 25,
      departedDeltaMinutes: 20,
      diningDurationMinutes: 85,
    });
    expect(result.snapshot.waitlistEntries.map((w) => w.id)).toEqual(["wl_same_day"]);
    expect(result.snapshot.deposit?.status).toBe("applied");
    expect(result.snapshot.reservation?.tableName).toBe("T12");
    expect(result.snapshot.feedback?.rating).toBe(2);
    expect(JSON.stringify(result.snapshot)).not.toContain("+15551234567");
  });

  describe("the guest's waitlist entries (#14921)", () => {
    const entry = (id: string, createdAt: string, guestPhone = "+14155550123") => ({
      id,
      guestPhone,
      status: "seated",
      partySize: 4,
      position: 1,
      estimatedWaitMinutes: 20,
      notifiedAt: null,
      expiresAt: null,
      createdAt: new Date(createdAt),
    });
    const entriesOf = async (guestPhone: string, waitlistEntries: unknown[]) => {
      const { tx } = makeFakeClient({
        reservation: { ...BASE_RESERVATION, guestPhone },
        waitlistEntries,
      });
      const { snapshot } = await assembleRecoveryEvidence(tx as never, {
        venueId: "venue_a",
        reservationId: "res_1",
        now: NOW,
      });
      return snapshot.waitlistEntries.map((w) => w.id);
    };

    it("counts one made after midnight on the night that was still running", async () => {
      // 6 PM to 2 AM, every day.
      loadHours.mockResolvedValue({
        timezone: "America/Los_Angeles",
        config: {
          venueServices: [{ id: "dinner", name: "Dinner", position: 0 }],
          weeklySchedules: [{ id: "regular", name: "Regular", isDefault: true }],
          weeklyScheduleServices: Array.from({ length: 7 }, (_, weekday) => ({
            id: `dinner-${weekday}`,
            weeklyScheduleId: "regular",
            venueServiceId: "dinner",
            weekday,
            opensAt: 1080,
            lastSeatingAt: 1500,
            closesAt: 1560,
            seating: { version: 1, interval: 30 },
            bookingTypes: ["online"],
          })),
          dateExceptions: [],
          availabilityBlocks: [],
          availabilityBlockTables: [],
        },
        sectionMembership: new Map(),
      });

      expect(
        await entriesOf("+14155550123", [
          entry("night_before", "2026-12-24T08:10:00.000Z"), // Dec 24, 12:10 AM
          entry("same_night", "2026-12-25T08:10:00.000Z"), // Dec 25, 12:10 AM
        ])
      ).toEqual(["same_night"]);
    });

    it("finds one whose phone was typed differently, and nobody else's", async () => {
      expect(
        await entriesOf("(415) 555-0123", [
          entry("same_guest", "2026-12-25T01:55:00.000Z"),
          entry("someone_else", "2026-12-25T01:55:00.000Z", "+14155550199"),
        ])
      ).toEqual(["same_guest"]);
    });
  });

  it("finds when a joined party left, though clearing a table names no booking (#14371)", async () => {
    const event = (
      id: string,
      tableId: string,
      toStatus: string,
      time: string,
      booking?: string
    ) => ({
      id,
      tableId,
      fromStatus: toStatus === "OCCUPIED" ? "AVAILABLE" : "OCCUPIED",
      toStatus,
      actorType: "staff",
      actedVia: null,
      createdAt: new Date(`2026-12-25T${time}:00.000Z`),
      reservationId: booking ?? null,
    });
    const history = [
      event("before", "tbl_1", "DIRTY", "01:40"),
      event("sat_1", "tbl_1", "OCCUPIED", "02:05", "res_1"),
      event("sat_2", "tbl_2", "OCCUPIED", "02:05", "res_1"),
      event("left_2", "tbl_2", "DIRTY", "03:20"),
      event("left_1", "tbl_1", "DIRTY", "03:35"),
      event("next", "tbl_1", "OCCUPIED", "03:50", "res_2"),
      event("next_left", "tbl_1", "DIRTY", "04:50"),
    ];
    const { tx } = makeFakeClient({ reservation: BASE_RESERVATION });
    tx.tableEvent.findMany.mockImplementation((async ({
      where,
    }: {
      where: { reservationId?: string; fromStatus?: string };
    }) =>
      history.filter(
        (e) =>
          (!where.reservationId || e.reservationId === where.reservationId) &&
          (!where.fromStatus || e.fromStatus === where.fromStatus)
      )) as never);

    const { snapshot } = await assembleRecoveryEvidence(tx as never, {
      venueId: "venue_a",
      reservationId: "res_1",
      now: NOW,
    });

    expect(snapshot.tableEvents.map((e) => e.id)).toEqual(["sat_1", "sat_2", "left_2", "left_1"]);
    expect(snapshot.timing).toMatchObject({
      seatedAt: "2026-12-25T02:05:00.000Z",
      departedAt: "2026-12-25T03:35:00.000Z",
      diningDurationMinutes: 90,
    });
  });

  it("handles missing optional deposit, waitlist, table events, and feedback cleanly", async () => {
    const { tx } = makeFakeClient({
      reservation: {
        ...BASE_RESERVATION,
        guestPhone: null,
        deposit: null,
        table: null,
        venue: null,
      },
    });

    const result = await assembleRecoveryEvidence(tx as never, {
      venueId: "venue_a",
      reservationId: "res_1",
      now: NOW,
    });

    expect(result.reservationFound).toBe(true);
    expect(result.snapshot.deposit).toBeNull();
    expect(result.snapshot.waitlistEntries).toEqual([]);
    expect(result.snapshot.reservationEvents).toEqual([]);
    expect(result.snapshot.tableEvents).toEqual([]);
    expect(result.snapshot.feedback).toBeNull();
    expect(result.snapshot.timing).toEqual({
      scheduledStartTime: "2026-12-25T02:00:00.000Z",
      scheduledEndTime: "2026-12-25T03:30:00.000Z",
      seatedAt: null,
      departedAt: null,
      seatedDelayMinutes: null,
      departedDeltaMinutes: null,
      diningDurationMinutes: null,
    });
  });

  it("returns empty snapshot when no reservationId is provided", async () => {
    const { tx } = makeFakeClient({});
    const result = await assembleRecoveryEvidence(tx as never, {
      venueId: "venue_a",
      reservationId: null,
      now: NOW,
    });
    expect(result).toEqual({
      reservationFound: true,
      snapshot: {
        version: 1,
        assembledAt: NOW.toISOString(),
        venueId: "venue_a",
        reservation: null,
        timing: null,
        reservationEvents: [],
        tableEvents: [],
        waitlistEntries: [],
        deposit: null,
        feedback: null,
      },
    });
  });
});

describe("recoveryCaseService", () => {
  it("createManual rejects reservationId belonging to another venue", async () => {
    const { client, createdCases } = makeFakeClient({ reservation: null });
    const res = await createRecoveryCaseService(client).createManual("venue_a", {
      summary: "Email complaint",
      reservationId: "res_other_venue",
    });
    expect(res).toEqual({ ok: false, reason: "reservation_not_found" });
    expect(createdCases).toEqual([]);
  });

  it("createManual inserts an OPEN MANUAL case with assembled snapshot", async () => {
    const { client } = makeFakeClient({});
    const res = await createRecoveryCaseService(client).createManual(
      "venue_a",
      { summary: "External review complaint" },
      NOW
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.status).toBe("OPEN");
      expect(res.data.source).toBe("MANUAL");
      expect(res.data.reservationId).toBeNull();
      expect(res.data.evidenceSnapshot.venueId).toBe("venue_a");
    }
  });

  it("update transitions OPEN -> RESOLVED and rejects subsequent resolve or dismiss with already_closed", async () => {
    const { client } = makeFakeClient({
      cases: [
        {
          id: "rc_1",
          venueId: "venue_a",
          status: "OPEN",
          source: "FEEDBACK",
          reservationId: "res_1",
          feedbackId: "fb_1",
          summary: "2-star feedback",
          evidenceSnapshot: {
            version: 1,
            assembledAt: NOW.toISOString(),
            venueId: "venue_a",
            reservation: null,
            timing: null,
            reservationEvents: [],
            tableEvents: [],
            waitlistEntries: [],
            deposit: null,
            feedback: null,
          },
          resolutionNote: null,
          resolvedBySub: null,
          resolvedAt: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    });
    const service = createRecoveryCaseService(client);

    const resolved = await service.update(
      "venue_a",
      "rc_1",
      { status: "RESOLVED", resolutionNote: "Offered dessert voucher" },
      "auth0|manager",
      NOW
    );
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.data.status).toBe("RESOLVED");
      expect(resolved.data.resolvedBySub).toBe("auth0|manager");
      expect(resolved.data.resolvedAt).toBe(NOW.toISOString());
    }

    const secondResolve = await service.update(
      "venue_a",
      "rc_1",
      { status: "RESOLVED" },
      "auth0|manager",
      NOW
    );
    expect(secondResolve).toEqual({ ok: false, reason: "already_closed" });

    const dismiss = await service.update(
      "venue_a",
      "rc_1",
      { status: "DISMISSED" },
      "auth0|manager",
      NOW
    );
    expect(dismiss).toEqual({ ok: false, reason: "already_closed" });
  });

  it("update returns not_found for missing or cross-venue case", async () => {
    const { client } = makeFakeClient({ cases: [] });
    const res = await createRecoveryCaseService(client).update(
      "venue_b",
      "rc_1",
      { status: "DISMISSED" },
      "auth0|manager"
    );
    expect(res).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("listGuestNotes (#15045)", () => {
  const NOW = new Date("2026-12-30T12:00:00.000Z");
  const row = (id: string, comment: string | null) => ({
    id,
    rating: 5,
    tags: ["service"],
    comment,
    submittedAt: new Date("2026-12-29T15:00:00.000Z"),
    reservation: {
      id: `res_${id}`,
      guestName: "Ana Diaz",
      date: new Date("2026-12-28T00:00:00.000Z"),
      startTime: new Date("2026-12-29T00:30:00.000Z"),
    },
  });

  function notesService(rows: ReturnType<typeof row>[]) {
    const findMany = vi.fn(async (_args: unknown) => rows);
    const tx = {
      $executeRawUnsafe: vi.fn(async () => 1),
      $executeRaw: vi.fn(async () => 1),
      guestFeedback: { findMany },
    };
    const client = {
      ...tx,
      $transaction: vi.fn(async (fn: (inner: unknown) => unknown) => fn(tx)),
    } as unknown as PrismaClient;
    return { service: createRecoveryCaseService(client), findMany };
  }

  it("returns the notes of 4 and 5 star guests, with whose visit it was", async () => {
    const { service, findMany } = notesService([row("fb_1", "Maria was wonderful.")]);

    expect(await service.listGuestNotes("v1", NOW)).toEqual([
      {
        id: "fb_1",
        rating: 5,
        tags: ["service"],
        comment: "Maria was wonderful.",
        submittedAt: "2026-12-29T15:00:00.000Z",
        reservation: {
          id: "res_fb_1",
          guestName: "Ana Diaz",
          date: "2026-12-28",
          startTime: "2026-12-29T00:30:00.000Z",
        },
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          venueId: "v1",
          rating: { gte: 4 },
          comment: { not: null },
          submittedAt: { gte: new Date("2026-11-30T12:00:00.000Z") },
        },
        orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
        take: 20,
      })
    );
  });

  it("leaves out a note that holds only spaces", async () => {
    const { service } = notesService([row("fb_1", "  "), row("fb_2", "Lovely night")]);

    expect((await service.listGuestNotes("v1", NOW)).map((note) => note.id)).toEqual(["fb_2"]);
  });
});
