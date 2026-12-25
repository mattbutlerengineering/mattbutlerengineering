import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/index.js";
import { generateManageToken } from "../routes/public-reservations.js";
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
  const reservation = {
    findFirst: vi.fn(async () => opts.reservation ?? null),
  };
  const guestFeedback = {
    findUnique: vi.fn(async () => (opts.existing ? { id: "fb_1" } : null)),
    create: vi.fn(async ({ data }: { data: unknown }) => {
      if (opts.uniqueViolation) throw Object.assign(new Error("dup"), { code: "P2002" });
      created.push(data);
      return { id: "fb_new", ...(data as object) };
    }),
  };
  const tx = {
    reservation,
    guestFeedback,
    $executeRaw: vi.fn(async () => 1),
    $executeRawUnsafe: vi.fn(async () => 1),
  };
  const client = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  return { client: client as unknown as PrismaClient, reservation, guestFeedback, created };
}

const RES = {
  id: "res_1",
  venueId: "venue_a",
  date: new Date("2026-12-01T00:00:00.000Z"),
  venue: { name: "Bistro", slug: "bistro" },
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

  it("getContext returns null for a reservation outside the venue", async () => {
    const { client } = makeClient({ reservation: null });
    expect(await createGuestFeedbackService(client).getContext("venue_b", "res_1")).toBeNull();
  });

  it("submit inserts one row scoped to the venue", async () => {
    const { client, created } = makeClient({ reservation: RES });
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
