import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/index.js";
import { generateManageToken } from "./manage-token.js";
import { generateUnsubscribeToken } from "./post-visit-notifier.js";
import {
  createGuestFeedbackService,
  DuplicateGuestFeedbackError,
  generateFeedbackToken,
  GUEST_FEEDBACK_TOKEN_TTL_MS,
  verifyFeedbackToken,
} from "./guest-feedback.js";

const NOW = 1_800_000_000_000;

describe("feedback token", () => {
  it("round-trips a reservation id", () => {
    const token = generateFeedbackToken("res_1", NOW);
    expect(verifyFeedbackToken(token, NOW + 1000)).toEqual({ valid: true, reservationId: "res_1" });
  });

  it("rejects an expired token", () => {
    const token = generateFeedbackToken("res_1", NOW);
    expect(verifyFeedbackToken(token, NOW + GUEST_FEEDBACK_TOKEN_TTL_MS + 1)).toEqual({
      valid: false,
      reason: "expired",
    });
  });

  it("rejects a tampered signature or reservation id", () => {
    const token = generateFeedbackToken("res_1", NOW);
    const [, expiry, sig] = token.split(".");
    const forged = `res_2.${expiry}.${sig}`;
    expect(verifyFeedbackToken(forged, NOW)).toMatchObject({ valid: false, reason: "invalid" });
    expect(verifyFeedbackToken("garbage", NOW)).toMatchObject({ valid: false });
  });

  it("rejects manage and unsubscribe tokens (domain separation)", () => {
    expect(verifyFeedbackToken(generateManageToken("res_1", "a@b.co"), NOW).valid).toBe(false);
    expect(verifyFeedbackToken(generateUnsubscribeToken("guest_1"), NOW).valid).toBe(false);
  });
});

function makeClient(opts: {
  existing?: boolean;
  reservation?: unknown;
  uniqueViolation?: boolean;
}) {
  const created: unknown[] = [];
  const createdCases: unknown[] = [];
  const reservation = {
    findFirst: vi.fn(async () => opts.reservation ?? null),
  };
  const reservationEvent = { findMany: vi.fn(async () => []) };
  const tableEvent = { findMany: vi.fn(async () => []) };
  const waitlistEntry = { findMany: vi.fn(async () => []) };
  const guestFeedback = {
    findUnique: vi.fn(async () => (opts.existing ? { id: "fb_1" } : null)),
    create: vi.fn(async ({ data }: { data: unknown }) => {
      if (opts.uniqueViolation) throw Object.assign(new Error("dup"), { code: "P2002" });
      const row = {
        id: "fb_new",
        submittedAt: new Date("2026-12-01T22:00:00.000Z"),
        ...(data as object),
      };
      created.push(data);
      return row;
    }),
  };
  const recoveryCase = {
    create: vi.fn(async ({ data }: { data: unknown }) => {
      createdCases.push(data);
      return { id: "rc_1", ...(data as object) };
    }),
  };
  const tx = {
    reservation,
    reservationEvent,
    tableEvent,
    waitlistEntry,
    guestFeedback,
    recoveryCase,
    $executeRaw: vi.fn(async () => 1),
    $executeRawUnsafe: vi.fn(async () => 1),
  };
  const client = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  return {
    client: client as unknown as PrismaClient,
    reservation,
    guestFeedback,
    created,
    createdCases,
  };
}

const RES = {
  id: "res_1",
  venueId: "venue_a",
  date: new Date("2026-12-01T00:00:00.000Z"),
  startTime: new Date("2026-12-01T20:00:00.000Z"),
  venue: { name: "Bistro", slug: "bistro", ianaTimezone: "UTC" },
};

describe("guestFeedbackService", () => {
  it("getContext returns venue + visit date + submitted, and no guest PII", async () => {
    const { client, reservation } = makeClient({ reservation: RES, existing: true });
    const ctx = await createGuestFeedbackService(client).getContext("venue_a", "res_1");
    expect(ctx).toEqual({
      venueName: "Bistro",
      venueSlug: "bistro",
      visitDate: "2026-12-01",
      submitted: true,
    });
    const arg = reservation.findFirst.mock.calls[0] as unknown as [
      { where: object; select: object },
    ];
    expect(arg[0].where).toEqual({ id: "res_1", venueId: "venue_a" });
    expect(JSON.stringify(arg[0].select)).not.toMatch(/email|phone|notes|guest/i);
  });

  // The email dates the visit from startTime on the venue's clock, so the page must too (#15476).
  it("getContext dates an after-midnight visit by the day the guest arrived", async () => {
    const { client } = makeClient({
      reservation: {
        ...RES,
        startTime: new Date("2026-12-02T08:30:00.000Z"),
        venue: { name: "Bistro", slug: "bistro", ianaTimezone: "America/Los_Angeles" },
      },
    });
    const ctx = await createGuestFeedbackService(client).getContext("venue_a", "res_1");
    expect(ctx?.visitDate).toBe("2026-12-02");
  });

  it("getContext returns null for a reservation outside the venue", async () => {
    const { client } = makeClient({ reservation: null });
    expect(await createGuestFeedbackService(client).getContext("venue_b", "res_1")).toBeNull();
  });

  it("submit inserts one row scoped to the venue and creates no recovery case for rating >= 4", async () => {
    const { client, created, createdCases } = makeClient({ reservation: RES });
    const result = await createGuestFeedbackService(client).submit("venue_a", "res_1", {
      rating: 4,
      tags: ["service"],
      comment: "lovely",
    });
    expect(result).toBe("created");
    expect(created).toEqual([
      {
        venueId: "venue_a",
        reservationId: "res_1",
        rating: 4,
        tags: ["service"],
        comment: "lovely",
      },
    ]);
    expect(createdCases).toEqual([]);
  });

  it("submit auto-creates one OPEN RecoveryCase with evidenceSnapshot when rating <= 3", async () => {
    const { client, createdCases } = makeClient({
      reservation: {
        ...RES,
        startTime: new Date("2026-12-01T18:00:00.000Z"),
        endTime: new Date("2026-12-01T19:30:00.000Z"),
        partySize: 2,
        status: "COMPLETED",
        tableId: "tbl_1",
        source: "direct",
        guestPhone: null,
        cancellationReason: null,
        cancellationNote: null,
        overrideReason: null,
        overrideLimits: [],
        table: { name: "T1" },
        deposit: null,
      },
    });
    const result = await createGuestFeedbackService(client).submit("venue_a", "res_1", {
      rating: 2,
      tags: ["wait"],
      comment: "Long wait for table",
    });
    expect(result).toBe("created");
    expect(createdCases).toHaveLength(1);
    expect(createdCases[0]).toMatchObject({
      venueId: "venue_a",
      status: "OPEN",
      source: "FEEDBACK",
      reservationId: "res_1",
      feedbackId: "fb_new",
      summary: "2-star feedback: Long wait for table",
    });
  });

  it("submit throws DuplicateGuestFeedbackError and creates no second RecoveryCase", async () => {
    const { client, createdCases } = makeClient({ reservation: RES, uniqueViolation: true });
    await expect(
      createGuestFeedbackService(client).submit("venue_a", "res_1", { rating: 2 })
    ).rejects.toBeInstanceOf(DuplicateGuestFeedbackError);
    expect(createdCases).toEqual([]);
  });

  it("submit returns not_found for a reservation outside the venue", async () => {
    const { client, created } = makeClient({ reservation: null });
    expect(await createGuestFeedbackService(client).submit("venue_b", "res_1", { rating: 5 })).toBe(
      "not_found"
    );
    expect(created).toEqual([]);
  });

  it("submit throws DuplicateGuestFeedbackError on a second submission", async () => {
    const { client } = makeClient({ reservation: RES, uniqueViolation: true });
    await expect(
      createGuestFeedbackService(client).submit("venue_a", "res_1", { rating: 5 })
    ).rejects.toBeInstanceOf(DuplicateGuestFeedbackError);
  });
});
