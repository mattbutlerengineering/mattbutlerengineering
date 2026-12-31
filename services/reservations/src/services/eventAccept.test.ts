import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- loose in-memory fake rows

const state = vi.hoisted(() => ({
  proposals: [] as Row[],
  reservations: [] as Row[],
  requests: [] as Row[],
  tables: [] as Row[],
  seq: 0,
}));

/** Prisma-ish `where` matcher: equality, `in`, `not`, `notIn`, `gt`, `lt`, `gte`, `lte`, `AND`. */
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === "AND" && Array.isArray(cond)) {
      return cond.every((sub) => matches(row, sub));
    }
    if (key === "OR" && Array.isArray(cond)) {
      return cond.some((sub) => matches(row, sub));
    }
    if (key === "combination" && cond && typeof cond === "object") {
      const members = row.combination?.members;
      const some = cond.members?.some;
      if (!Array.isArray(members) || !some) return false;
      return members.some((m: Row) => matches(m, some));
    }
    if (!(key in row)) return true;
    const v = row[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(v);
      if ("notIn" in cond) return !cond.notIn.includes(v);
      if ("not" in cond) return v !== cond.not;
      if ("gt" in cond) return v > cond.gt;
      if ("lt" in cond) return v < cond.lt;
      if ("gte" in cond && v < cond.gte) return false;
      if ("lte" in cond && v > cond.lte) return false;
      return true;
    }
    return v === cond;
  });
}

const tx = vi.hoisted(() => ({
  $executeRaw: vi.fn().mockResolvedValue(1),
  $queryRaw: vi.fn().mockResolvedValue([]),
  eventProposal: {} as Row,
  eventRequest: {} as Row,
  reservation: {} as Row,
  reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
  reservationEvent: { create: vi.fn() },
  scheduledJob: { createMany: vi.fn() },
  table: {} as Row,
  venue: {
    findUnique: vi.fn().mockResolvedValue({
      freeCancellationHours: 48,
      lateCancellationFeePercent: 30,
      noShowFeePercent: 100,
    }),
  },
}));

Object.assign(tx.eventProposal, {
  findFirst: async ({ where }: Row) => state.proposals.find((p) => matches(p, where)) ?? null,
  findUniqueOrThrow: async ({ where }: Row) => {
    const p = state.proposals.find((r) => r.id === where.id)!;
    return {
      ...p,
      request: state.requests.find((r) => r.id === p.requestId),
      venue: { currencyCode: p.currencyCode ?? "USD", ianaTimezone: "America/New_York" },
    };
  },
  update: async ({ where, data }: Row) =>
    Object.assign(
      state.proposals.find((p) => p.id === where.id)!,
      data
    ),
  updateMany: async ({ where, data }: Row) => {
    const rows = state.proposals.filter((p) => matches(p, where));
    rows.forEach((r) => Object.assign(r, data));
    return { count: rows.length };
  },
});
Object.assign(tx.eventRequest, {
  update: async ({ where, data }: Row) =>
    Object.assign(
      state.requests.find((r) => r.id === where.id)!,
      data
    ),
});
Object.assign(tx.reservation, {
  findMany: async ({ where }: Row) => state.reservations.filter((r) => matches(r, where)),
  findFirst: async ({ where }: Row) => state.reservations.find((r) => matches(r, where)) ?? null,
  findUnique: async ({ where }: Row) => state.reservations.find((r) => matches(r, where)) ?? null,
  create: async ({ data }: Row) => {
    const row = { id: `r${++state.seq}`, createdAt: new Date("2027-01-01T12:00:00Z"), ...data };
    state.reservations.push(row);
    return row;
  },
  update: async ({ where, data }: Row) =>
    Object.assign(
      state.reservations.find((r) => r.id === where.id)!,
      data
    ),
  updateMany: vi.fn(async ({ where, data }: Row) => {
    const rows = state.reservations.filter((r) => matches(r, where));
    rows.forEach((r) => Object.assign(r, data));
    return { count: rows.length };
  }),
});
Object.assign(tx.table, {
  findMany: async ({ where }: Row) => state.tables.filter((t) => matches(t, where)),
});

vi.mock("./database.js", () => ({
  prisma: {
    reservation: tx.reservation,
    eventProposal: {
      findFirst: async ({ where }: Row) => {
        const found = state.proposals.find((p) => matches(p, where));
        return found ? { request: state.requests.find((r) => r.id === found.requestId) } : null;
      },
    },
  },
}));
const resolveGuestLink = vi.hoisted(() => vi.fn(async () => ({ ok: true, guestId: null })));
vi.mock("./guest-link.js", () => ({ resolveGuestLink }));
vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: (_c: unknown, _v: unknown, work: (t: unknown) => unknown) => work(tx),
}));
vi.mock("./public-proposal.js", () => ({
  TOKEN_PATTERN: /^[A-Za-z0-9_-]{43}$/,
  hashProposalToken: (t: string) => `hash:${t}`,
  resolveProposalVenueId: async (hash: string) =>
    state.proposals.some((p) => p.tokenHash === hash) ? "venue-1" : null,
}));

import {
  acceptProposal,
  declineProposal,
  finalizeEventAccept,
  onEventDepositHeld,
  releaseEventHold,
  setEventAcceptLogger,
  type AcceptDeps,
} from "./eventAccept.js";
import { EVENT_HOLD_MINUTES, eventWindow } from "./event-window.js";
import { StripeOperationError } from "./stripe.js";
import { setBigTableJobs } from "./big-table-jobs.js";
import { expireEventHold, type EventHoldExpiryDeps } from "./event-hold-expiry.js";

const TOKEN_A = "A".repeat(43);
const TOKEN_B = "B".repeat(43);
const NOW = new Date("2027-01-01T12:00:00Z");

function proposal(id: string, token: string, tableIds: string[], extra: Row = {}): Row {
  return {
    id,
    venueId: "venue-1",
    requestId: `req-${id}`,
    arrangement: { tableIds },
    depositCents: 50_000,
    tokenHash: `hash:${token}`,
    expiresAt: new Date("2027-01-10T00:00:00Z"),
    status: "SENT",
    eventId: null,
    ...extra,
  };
}

function seed(proposals: Row[]): void {
  state.proposals = proposals;
  state.requests = proposals.map((p) => ({
    id: p.requestId,
    partySize: 14,
    requestedDate: new Date("2027-01-15"),
    guestName: "Ada",
    guestEmail: "ada@example.com",
    guestPhone: null,
  }));
  state.reservations = [];
  state.tables = [
    { id: "t1", venueId: "venue-1", isActive: true, capacity: 8 },
    { id: "t2", venueId: "venue-1", isActive: true, capacity: 8 },
    { id: "t3", venueId: "venue-1", isActive: true, capacity: 8 },
  ];
}

function makeDeps(): AcceptDeps & {
  createPaymentIntent: ReturnType<typeof vi.fn>;
  deps: AcceptDeps;
  depositRows: Row[];
} {
  const depositRows: Row[] = [];
  const createPaymentIntent = vi.fn(async (a: Row) => ({
    id: `pi_${a.idempotencyKey}`,
    clientSecret: `secret_${a.idempotencyKey}`,
  }));
  const deposits = {
    getByReservationId: vi.fn(
      async (id: string) => depositRows.find((d) => d.reservationId === id) ?? null
    ),
    create: vi.fn(async (o: Row) => {
      const row = { id: `dep${depositRows.length + 1}`, status: "pending", ...o };
      depositRows.push(row);
      return row;
    }),
    refund: vi.fn(),
    refundCaptured: vi.fn(),
  };
  const deps = {
    payments: { createPaymentIntent },
    deposits,
    retryDelayMs: 0,
  } as unknown as AcceptDeps;
  return { ...deps, createPaymentIntent, deps, depositRows };
}

function expiryDeps(m: { deps: AcceptDeps; depositRows: Row[] }, ...statuses: string[]) {
  m.depositRows.forEach((d) => (d.stripePaymentIntentId ??= "pi_1"));
  const cancelPaymentIntent = vi.fn().mockResolvedValue({ id: "pi_1", status: "canceled" });
  const markCaptured = vi.fn().mockResolvedValue(true);
  const retrievePaymentIntent = vi.fn(async () => ({
    id: "pi_1",
    status: statuses.length > 1 ? statuses.shift()! : statuses[0]!,
  }));
  const deps = {
    payments: { cancelPaymentIntent, retrievePaymentIntent },
    deposits: { ...m.deps.deposits, markCaptured },
  } as unknown as EventHoldExpiryDeps;
  return { deps, cancelPaymentIntent, markCaptured };
}

beforeEach(() => {
  seed([proposal("p1", TOKEN_A, ["t1", "t2"])]);
});

describe("acceptProposal", () => {
  it("holds every arrangement table as linked PENDING reservations and asks for the deposit", async () => {
    const m = makeDeps();
    const out = await acceptProposal(TOKEN_A, m.deps, NOW);

    expect(out.kind).toBe("payment_required");
    expect(state.reservations.map((r) => r.tableId).sort()).toEqual(["t1", "t2"]);
    expect(new Set(state.reservations.map((r) => r.eventId)).size).toBe(1);
    expect(state.reservations.every((r) => r.status === "PENDING")).toBe(true);
    expect(state.reservations.reduce((n, r) => n + r.partySize, 0)).toBe(14);
    expect(m.createPaymentIntent).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 50_000, currency: "usd" })
    );
    // Not accepted until the deposit is held.
    expect(state.proposals[0]!.status).toBe("SENT");
  });

  it("links every table to the requester's existing guest profile (#15293)", async () => {
    resolveGuestLink.mockResolvedValueOnce({ ok: true, guestId: "guest-ada" } as never);

    await acceptProposal(TOKEN_A, makeDeps().deps, NOW);

    expect(resolveGuestLink).toHaveBeenLastCalledWith({
      venueId: "venue-1",
      guestEmail: "ada@example.com",
      guestPhone: null,
    });
    expect(state.reservations.map((r) => r.guestId)).toEqual(["guest-ada", "guest-ada"]);
  });

  it("still holds the tables when the profile lookup fails", async () => {
    resolveGuestLink.mockRejectedValueOnce(new Error("db down"));

    const out = await acceptProposal(TOKEN_A, makeDeps().deps, NOW);

    expect(out.kind).toBe("payment_required");
    expect(state.reservations).toHaveLength(2);
  });

  it("share-locks its own venue row before any row or table lock (#15065)", async () => {
    tx.$executeRaw.mockClear();
    tx.$queryRaw.mockClear();

    await acceptProposal(TOKEN_A, makeDeps().deps, NOW);

    const raw = tx.$executeRaw.mock.calls.map(
      ([query]) => query as { strings: string[]; values: unknown[] }
    );
    const venueLocks = raw.filter((query) => query.strings.join("").includes("FROM venues"));
    expect(raw[0]!.strings.join("")).toContain("FOR SHARE");
    expect(venueLocks).toEqual([raw[0]]);
    expect(raw[0]!.values).toEqual(["venue-1"]);
    expect(raw.some((query) => query.strings.join("").includes("pg_advisory_xact_lock"))).toBe(
      true
    );
    // The proposal's FOR UPDATE comes after: a closure command holds the venue row first too.
    expect(tx.$executeRaw.mock.invocationCallOrder[0]!).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[0]!
    );
  });

  it("books every guest when the arrangement has fewer seats than the party", async () => {
    state.requests[0]!.partySize = 20;
    await acceptProposal(TOKEN_A, makeDeps().deps, NOW);

    expect(state.reservations.map((r) => [r.tableId, r.partySize])).toEqual([
      ["t1", 8],
      ["t2", 12],
    ]);
  });

  it("adds no guest for a table the party does not need", async () => {
    seed([proposal("p1", TOKEN_A, ["t1", "t2", "t3"])]);
    state.requests[0]!.partySize = 12;
    await acceptProposal(TOKEN_A, makeDeps().deps, NOW);

    expect(state.reservations.map((r) => [r.tableId, r.partySize])).toEqual([
      ["t1", 8],
      ["t2", 3],
      ["t3", 1],
    ]);
  });

  it("uses the room up to each table's maximum before going over one (#14538)", async () => {
    state.requests[0]!.partySize = 20;
    for (const table of state.tables) Object.assign(table, { maxCovers: 10 });
    await acceptProposal(TOKEN_A, makeDeps().deps, NOW);

    expect(state.reservations.map((r) => [r.tableId, r.partySize])).toEqual([
      ["t1", 10],
      ["t2", 10],
    ]);
  });

  it("checks table conflicts in one query each, not one per table", async () => {
    seed([proposal("p1", TOKEN_A, ["t1", "t2", "t3"])]);
    const m = makeDeps();
    const reservationFindFirst = vi.spyOn(tx.reservation, "findFirst");
    const holdFindFirst = vi.spyOn(tx.reservationHold, "findFirst");

    await acceptProposal(TOKEN_A, m.deps, NOW);

    expect(reservationFindFirst).toHaveBeenCalledTimes(1);
    expect(holdFindFirst).toHaveBeenCalledTimes(1);

    reservationFindFirst.mockRestore();
    holdFindFirst.mockRestore();
  });

  it("edge: one table already booked -> conflict, nothing held, no Stripe charge", async () => {
    state.reservations.push({ id: "other", tableId: "t2", status: "CONFIRMED", eventId: null });
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("conflict");
    expect(state.reservations).toHaveLength(1);
    expect(state.proposals[0]!.eventId).toBeNull();
    expect(m.createPaymentIntent).not.toHaveBeenCalled();
  });

  it("edge: accepting twice -> one set of reservations and one deposit (same idempotency key)", async () => {
    const m = makeDeps();
    const first = await acceptProposal(TOKEN_A, m.deps, NOW);
    const second = await acceptProposal(TOKEN_A, m.deps, NOW);

    expect(state.reservations).toHaveLength(2);
    expect(m.depositRows).toHaveLength(1);
    const keys = m.createPaymentIntent.mock.calls.map((c) => c[0].idempotencyKey);
    expect(new Set(keys).size).toBe(1);
    expect(second).toEqual(first);
  });

  it("edge: two guests competing for the same table -> exactly one wins", async () => {
    seed([proposal("p1", TOKEN_A, ["t1", "t2"]), proposal("p2", TOKEN_B, ["t2", "t3"])]);
    const m = makeDeps();

    const kinds = [
      (await acceptProposal(TOKEN_A, m.deps, NOW)).kind,
      (await acceptProposal(TOKEN_B, m.deps, NOW)).kind,
    ];
    expect(kinds).toEqual(["payment_required", "conflict"]);
    expect(state.reservations.filter((r) => r.tableId === "t2")).toHaveLength(1);
  });

  it("an abandoned hold frees its tables for the next guest", async () => {
    seed([proposal("p1", TOKEN_A, ["t1", "t2"]), proposal("p2", TOKEN_B, ["t2", "t3"])]);
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);

    const later = new Date(NOW.getTime() + (EVENT_HOLD_MINUTES + 1) * 60_000);
    state.reservations.forEach((r) => (r.createdAt = NOW));

    expect((await acceptProposal(TOKEN_B, m.deps, later)).kind).toBe("payment_required");
    expect(state.reservations.filter((r) => r.status === "CANCELLED")).toHaveLength(2);
    expect(state.proposals[0]!.eventId).toBeNull();
  });

  it("frees an abandoned hold's tables once the time to pay is over, unasked (#14341)", async () => {
    const schedule = vi.fn(async () => undefined);
    setBigTableJobs({ schedule } as never, { error: vi.fn() });
    try {
      const m = makeDeps();
      await acceptProposal(TOKEN_A, m.deps, NOW);
      await acceptProposal(TOKEN_A, m.deps, NOW);
      const eventId = state.proposals[0]!.eventId as string;
      expect(schedule.mock.calls).toEqual([
        [
          "event-hold-expiry",
          { eventId, venueId: "venue-1" },
          EVENT_HOLD_MINUTES * 60_000,
          `event-hold-expiry_${eventId}`,
        ],
      ]);

      const stripe = expiryDeps(m, "requires_payment_method");
      await expireEventHold({ venueId: "venue-1", eventId }, stripe.deps);
      // The card form the guest may still have open can no longer charge them.
      expect(stripe.cancelPaymentIntent).toHaveBeenCalledOnce();
      expect(state.reservations.every((r) => r.status === "CANCELLED")).toBe(true);
      expect(state.proposals[0]).toMatchObject({ status: "SENT", eventId: null });
      // Money that arrives after that is given back.
      expect(await finalizeEventAccept("venue-1", eventId)).toBe("lost");
    } finally {
      setBigTableJobs(null, { error: vi.fn() });
    }
  });

  it("does not touch an event whose deposit was paid in time", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;
    await finalizeEventAccept("venue-1", eventId);
    m.depositRows[0]!.status = "applied";
    const stripe = expiryDeps(m, "succeeded");
    await expireEventHold({ venueId: "venue-1", eventId }, stripe.deps);
    expect(state.reservations.every((r) => r.status === "CONFIRMED")).toBe(true);
    expect(stripe.cancelPaymentIntent).not.toHaveBeenCalled();
  });

  it("stores the cancellation terms the guest accepted under (#15534)", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;
    await finalizeEventAccept("venue-1", eventId);
    expect(state.proposals[0]!.acceptedTerms).toEqual({
      freeCancellationHours: 48,
      lateCancellationFeePercent: 30,
      noShowFeePercent: 100,
    });
  });

  it("keeps an event paid in time whose payment notice is late", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;
    const stripe = expiryDeps(m, "succeeded");
    await expireEventHold({ venueId: "venue-1", eventId }, stripe.deps);
    expect(stripe.markCaptured).toHaveBeenCalledOnce();
    expect(state.reservations.every((r) => r.status === "CONFIRMED")).toBe(true);
    expect(state.proposals[0]!.status).toBe("ACCEPTED");
  });

  it.each(["held", "applied"])(
    "finishes accepting a paid event when an earlier run stopped at a %s deposit",
    async (status) => {
      const m = makeDeps();
      await acceptProposal(TOKEN_A, m.deps, NOW);
      const eventId = state.proposals[0]!.eventId as string;
      const stripe = expiryDeps(m, "succeeded");
      // The first run records the payment, then dies before the event is accepted.
      stripe.markCaptured.mockImplementationOnce(async () => {
        m.depositRows[0]!.status = status;
        throw new Error("connection lost");
      });
      const run = () => expireEventHold({ venueId: "venue-1", eventId }, stripe.deps);
      await expect(run()).rejects.toThrow("connection lost");
      await run();
      expect(state.reservations.every((r) => r.status === "CONFIRMED")).toBe(true);
      expect(state.proposals[0]!.status).toBe("ACCEPTED");
    }
  );

  it("keeps an event paid in the moment before its payment is stopped", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;
    const stripe = expiryDeps(m, "requires_payment_method", "succeeded");
    stripe.cancelPaymentIntent.mockRejectedValueOnce(
      new StripeOperationError(
        { code: "payment_intent_unexpected_state" },
        "StripeInvalidRequestError",
        false
      )
    );
    await expireEventHold({ venueId: "venue-1", eventId }, stripe.deps);
    expect(state.proposals[0]!.status).toBe("ACCEPTED");
  });

  it("leaves the tables held, to be looked at again, while a payment is going through", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;
    const stripe = expiryDeps(m, "processing");
    await expect(expireEventHold({ venueId: "venue-1", eventId }, stripe.deps)).rejects.toThrow(
      /still processing/
    );
    expect(state.reservations.every((r) => r.status === "PENDING")).toBe(true);
    expect(stripe.cancelPaymentIntent).not.toHaveBeenCalled();
  });

  it("stops the payment of an event whose tables another guest already took", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;
    await releaseEventHold("venue-1", eventId);
    const stripe = expiryDeps(m, "requires_payment_method");
    await expireEventHold({ venueId: "venue-1", eventId }, stripe.deps);
    expect(stripe.cancelPaymentIntent).toHaveBeenCalledOnce();
  });

  it("never cancels a table that was confirmed while an accept was clearing stale holds", async () => {
    seed([proposal("p1", TOKEN_A, ["t1", "t2"]), proposal("p2", TOKEN_B, ["t2", "t3"])]);
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;
    const later = new Date(NOW.getTime() + (EVENT_HOLD_MINUTES + 1) * 60_000);
    // The payment commits between the sweep's read and its write.
    const readRows = tx.reservation.findMany;
    let raced = false;
    tx.reservation.findMany = async (args: Row) => {
      const rows = (await readRows(args)).map((r: Row) => ({ ...r }));
      if (!raced && args.where.eventId?.in) {
        raced = true;
        await finalizeEventAccept("venue-1", eventId);
      }
      return rows;
    };
    try {
      expect((await acceptProposal(TOKEN_B, m.deps, later)).kind).toBe("conflict");
    } finally {
      tx.reservation.findMany = readRows;
    }
    expect(raced).toBe(true);
    expect(state.reservations.map((r) => r.status)).toEqual(["CONFIRMED", "CONFIRMED"]);
  });

  it("edge: expired proposal -> expired, no hold", async () => {
    seed([proposal("p1", TOKEN_A, ["t1"], { expiresAt: new Date("2026-12-31T00:00:00Z") })]);
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("expired");
    expect(state.reservations).toHaveLength(0);
    expect(m.createPaymentIntent).not.toHaveBeenCalled();
  });

  it("books the tables in the language of the guest's request (#14896)", async () => {
    seed([proposal("p1", TOKEN_A, ["t1", "t2"], { startTime: "18:00", endTime: "22:00" })]);
    state.requests[0]!.locale = "es-MX";

    await acceptProposal(TOKEN_A, makeDeps().deps, NOW);

    expect(state.reservations.map((row) => row.locale)).toEqual(["es-MX", "es-MX"]);
  });

  it("a link still inside its 14 days is expired once the event has started", async () => {
    seed([proposal("p1", TOKEN_A, ["t1"], { startTime: "18:00", endTime: "22:00" })]);
    state.requests[0]!.requestedDate = new Date("2026-12-31");
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("expired");
    expect((await declineProposal(TOKEN_A, undefined, NOW)).kind).toBe("expired");
    expect(state.reservations).toHaveLength(0);
    expect(m.createPaymentIntent).not.toHaveBeenCalled();
  });

  it("an unknown or malformed token is missing", async () => {
    const m = makeDeps();
    expect((await acceptProposal("short", m.deps, NOW)).kind).toBe("missing");
    expect((await acceptProposal("C".repeat(43), m.deps, NOW)).kind).toBe("missing");
  });

  it("a failed deposit start releases every hold and leaves the proposal open", async () => {
    const m = makeDeps();
    m.createPaymentIntent.mockRejectedValueOnce(new Error("stripe down"));

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("payment_unavailable");
    expect(state.reservations.every((r) => r.status === "CANCELLED")).toBe(true);
    expect(state.proposals[0]).toMatchObject({ status: "SENT", eventId: null });
    // And the guest can try again.
    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("payment_required");
  });

  it("lets a guest finish an acceptance begun just before the event started", async () => {
    // 18:00 in New York on the requested date is 23:00Z.
    seed([proposal("p1", TOKEN_A, ["t1"], { startTime: "18:00", endTime: "22:00" })]);
    state.proposals[0]!.expiresAt = new Date("2027-01-20T00:00:00Z");
    const m = makeDeps();
    const at = (time: string) => new Date(`2027-01-15T${time}Z`);
    expect((await acceptProposal(TOKEN_A, m.deps, at("22:59:00"))).kind).toBe("payment_required");
    state.reservations.forEach((r) => (r.createdAt = at("22:59:00")));

    expect((await acceptProposal(TOKEN_A, m.deps, at("23:01:00"))).kind).toBe("payment_required");
    // Once the hold runs out, the start time closes the link for good.
    expect((await acceptProposal(TOKEN_A, m.deps, at("23:15:00"))).kind).toBe("expired");
  });

  it("never makes a new hold after the start, though part of the earlier one is live", async () => {
    seed([proposal("p1", TOKEN_A, ["t1", "t2"], { startTime: "18:00", endTime: "22:00" })]);
    state.proposals[0]!.expiresAt = new Date("2027-01-20T00:00:00Z");
    const m = makeDeps();
    const at = (time: string) => new Date(`2027-01-15T${time}Z`);
    await acceptProposal(TOKEN_A, m.deps, at("22:59:00"));
    state.reservations.forEach((r) => (r.createdAt = at("22:59:00")));
    state.reservations[0]!.status = "CANCELLED";

    expect((await acceptProposal(TOKEN_A, m.deps, at("23:01:00"))).kind).toBe("expired");
    expect(state.reservations).toHaveLength(2);
  });

  it("a zero deposit accepts straight away", async () => {
    seed([proposal("p1", TOKEN_A, ["t1"], { depositCents: 0 })]);
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("accepted");
    expect(m.createPaymentIntent).not.toHaveBeenCalled();
    expect(state.proposals[0]!.status).toBe("ACCEPTED");
    expect(state.reservations[0]!.status).toBe("CONFIRMED");
  });

  it("takes no deposit in a currency we do not charge, even one saved before (#15104)", async () => {
    seed([proposal("p1", TOKEN_A, ["t1"], { currencyCode: "KWD" })]);
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("accepted");
    expect(m.createPaymentIntent).not.toHaveBeenCalled();
    expect(state.reservations[0]!.status).toBe("CONFIRMED");
    // What was agreed is what the guest and the venue read from now on.
    expect(state.proposals[0]!.depositCents).toBe(0);
  });

  it("an already accepted proposal replays as accepted, holding nothing more", async () => {
    seed([proposal("p1", TOKEN_A, ["t1"], { status: "ACCEPTED" })]);
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("accepted");
    expect(state.reservations).toHaveLength(0);
  });

  it("edge: webhook before the replay -> the replay settles to the same final state", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    m.depositRows[0]!.status = "held"; // the webhook landed first

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("accepted");
    expect(state.proposals[0]!.status).toBe("ACCEPTED");
    expect(state.reservations.every((r) => r.status === "CONFIRMED")).toBe(true);
  });
});

describe("finalizeEventAccept / releaseEventHold", () => {
  it("edge: webhook after the redirect is idempotent (same final state)", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;

    expect(await finalizeEventAccept("venue-1", eventId)).toBe("accepted");
    expect(await finalizeEventAccept("venue-1", eventId)).toBe("accepted");
    expect(state.reservations.every((r) => r.status === "CONFIRMED")).toBe(true);
  });

  it("a release leaves the proposal open and the late payment is lost", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;
    await releaseEventHold("venue-1", eventId);

    expect(state.proposals[0]).toMatchObject({ status: "SENT", eventId: null });
    expect(await finalizeEventAccept("venue-1", eventId)).toBe("lost");
  });

  it("a deposit that lands after its holds were released is refunded, not kept", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;
    const anchor = state.reservations[0]!;
    await releaseEventHold("venue-1", eventId);

    const prisma = (await import("./database.js")).prisma as Row;
    prisma.reservation = {
      findUnique: async () => ({ venueId: "venue-1", eventId: anchor.eventId }),
    };
    await onEventDepositHeld({ id: "dep1", reservationId: anchor.id }, m.deposits);
    expect(m.deposits.refund).toHaveBeenCalledWith("dep1");
  });

  it("a declined card changes nothing: the same intent succeeding later still ACCEPTS, no refund", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const anchor = state.reservations[0]!;
    // payment_intent.payment_failed is not handled (the hold stays); the guest retries the card.
    expect(state.reservations.every((r) => r.status === "PENDING")).toBe(true);

    const prisma = (await import("./database.js")).prisma as Row;
    prisma.reservation = {
      findUnique: async () => ({ venueId: "venue-1", eventId: anchor.eventId }),
    };
    await onEventDepositHeld({ id: "dep1", reservationId: anchor.id }, m.deposits);

    expect(state.proposals[0]!.status).toBe("ACCEPTED");
    expect(state.reservations.every((r) => r.status === "CONFIRMED")).toBe(true);
    expect(m.deposits.refund).not.toHaveBeenCalled();
  });
});

describe("startDeposit failure handling", () => {
  const retriable = () => new StripeOperationError(new Error("net"), "StripeConnectionError", true);
  const permanent = () =>
    new StripeOperationError(new Error("bad"), "StripeInvalidRequestError", false);
  const logger = { error: vi.fn(), warn: vi.fn() };

  beforeEach(() => {
    logger.error.mockReset();
    logger.warn.mockReset();
    setEventAcceptLogger(logger);
  });

  it("retries a transient Stripe error (same idempotency key) and keeps the hold", async () => {
    const m = makeDeps();
    m.createPaymentIntent.mockRejectedValueOnce(retriable()).mockRejectedValueOnce(retriable());

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("payment_required");
    expect(m.createPaymentIntent).toHaveBeenCalledTimes(3);
    expect(new Set(m.createPaymentIntent.mock.calls.map((c) => c[0].idempotencyKey)).size).toBe(1);
    expect(state.reservations.every((r) => r.status === "PENDING")).toBe(true);
  });

  it("releases after retries are exhausted, and logs with context but no secrets", async () => {
    const m = makeDeps();
    m.createPaymentIntent.mockRejectedValue(retriable());

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("payment_unavailable");
    expect(m.createPaymentIntent).toHaveBeenCalledTimes(3);
    expect(state.reservations.every((r) => r.status === "CANCELLED")).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: expect.any(String), stripeType: "StripeConnectionError" }),
      expect.any(String)
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/secret_/);
  });

  it("does not retry a permanent error, and releases at once", async () => {
    const m = makeDeps();
    m.createPaymentIntent.mockRejectedValue(permanent());

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("payment_unavailable");
    expect(m.createPaymentIntent).toHaveBeenCalledTimes(1);
    expect(state.reservations.every((r) => r.status === "CANCELLED")).toBe(true);
  });

  it("a replay that fails does not release the live hold of the earlier attempt", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    m.createPaymentIntent.mockRejectedValue(permanent());

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("payment_unavailable");
    expect(state.reservations.every((r) => r.status === "PENDING")).toBe(true);
    expect(state.proposals[0]!.eventId).not.toBeNull();
  });

  it("a release that itself fails still answers payment_unavailable and is logged", async () => {
    const m = makeDeps();
    m.createPaymentIntent.mockRejectedValue(permanent());
    const original = tx.eventProposal.updateMany;
    tx.eventProposal.updateMany = async () => {
      throw new Error("db down");
    };

    try {
      expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("payment_unavailable");
    } finally {
      tx.eventProposal.updateMany = original;
    }
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ phase: "release" }),
      expect.any(String)
    );
  });
});

describe("eventWindow and time-windowed holds (#12878)", () => {
  it("uses exact venue-local startTime/endTime so lunch and next-day turns stay open", () => {
    const date = new Date("2027-06-15T00:00:00.000Z"); // EDT = UTC-4
    const win = eventWindow(date, {
      startTime: "18:00",
      endTime: "22:00",
      ianaTimezone: "America/New_York",
    });

    expect(win.startTime.toISOString()).toBe("2027-06-15T22:00:00.000Z");
    expect(win.endTime.toISOString()).toBe("2027-06-16T02:00:00.000Z");
    // Lunch (12:00–14:00 EDT = 16:00Z–18:00Z) ends well before 22:00Z.
    expect(new Date("2027-06-15T18:00:00.000Z").getTime()).toBeLessThan(win.startTime.getTime());
    // Next-day lunch (12:00 EDT = 16:00Z next day) starts well after 02:00Z.
    expect(new Date("2027-06-16T16:00:00.000Z").getTime()).toBeGreaterThan(win.endTime.getTime());
  });

  it("falls back to evening service window (17:00-23:00 local) when times are null and timezone is known", () => {
    const date = new Date("2027-06-15T00:00:00.000Z");
    const win = eventWindow(date, {
      startTime: null,
      endTime: null,
      ianaTimezone: "America/New_York",
    });
    expect(win.startTime.toISOString()).toBe("2027-06-15T21:00:00.000Z");
    expect(win.endTime.toISOString()).toBe("2027-06-16T03:00:00.000Z");
  });

  it("clamps endTime past startTime on DST spring-forward gap (2027-03-14 America/New_York 02:30-03:15)", () => {
    const date = new Date("2027-03-14T00:00:00.000Z");
    const win = eventWindow(date, {
      startTime: "02:30",
      endTime: "03:15",
      ianaTimezone: "America/New_York",
    });

    expect(win.endTime.getTime()).toBeGreaterThan(win.startTime.getTime());
    expect(win.endTime.getTime() - win.startTime.getTime()).toBe(45 * 60_000);
  });

  it("resolves (startTime, endTime) atomically and never mixes proposal.startTime with request.endTime", async () => {
    seed([proposal("p1", TOKEN_A, ["t1"], { startTime: "19:00", endTime: null })]);
    state.requests[0]!.startTime = "17:00";
    state.requests[0]!.endTime = "21:00";
    const m = makeDeps();

    const out = await acceptProposal(TOKEN_A, m.deps, NOW);

    expect(out.kind).toBe("payment_required");
    const created = state.reservations.filter((r) => r.eventId !== null);
    expect(created).toHaveLength(1);
    // Proposal set startTime=19:00 with null endTime -> 3h default (19:00-22:00 EST = 00:00Z-03:00Z),
    // NOT 19:00-21:00 mixed with request.endTime.
    expect(created[0]!.startTime.toISOString()).toBe("2027-01-16T00:00:00.000Z");
    expect(created[0]!.endTime.toISOString()).toBe("2027-01-16T03:00:00.000Z");
  });

  it("does not conflict with a same-day lunch reservation when the event is 18:00-22:00", async () => {
    seed([proposal("p1", TOKEN_A, ["t1", "t2"], { startTime: "18:00", endTime: "22:00" })]);
    // Existing lunch reservation on t1 (12:00–14:00 EST = 17:00Z–19:00Z on 2027-01-15)
    state.reservations.push({
      id: "lunch-1",
      venueId: "venue-1",
      tableId: "t1",
      date: new Date("2027-01-15T00:00:00.000Z"),
      startTime: new Date("2027-01-15T17:00:00.000Z"),
      endTime: new Date("2027-01-15T19:00:00.000Z"),
      status: "CONFIRMED",
      eventId: null,
      createdAt: NOW,
    });
    const m = makeDeps();

    const out = await acceptProposal(TOKEN_A, m.deps, NOW);

    expect(out.kind).toBe("payment_required");
    const created = state.reservations.filter((r) => r.eventId !== null);
    expect(created).toHaveLength(2);
    // 18:00–22:00 EST (UTC-5 in January) = 23:00Z–03:00Z+1
    expect(created[0]!.startTime.toISOString()).toBe("2027-01-15T23:00:00.000Z");
    expect(created[0]!.endTime.toISOString()).toBe("2027-01-16T03:00:00.000Z");
  });

  it("conflicts when an existing dinner reservation overlaps the event time window", async () => {
    seed([proposal("p1", TOKEN_A, ["t1", "t2"], { startTime: "18:00", endTime: "22:00" })]);
    // Dinner reservation 19:00–21:00 EST = 00:00Z–02:00Z on 2027-01-16
    state.reservations.push({
      id: "dinner-1",
      venueId: "venue-1",
      tableId: "t1",
      date: new Date("2027-01-15T00:00:00.000Z"),
      startTime: new Date("2027-01-16T00:00:00.000Z"),
      endTime: new Date("2027-01-16T02:00:00.000Z"),
      status: "CONFIRMED",
      eventId: null,
      createdAt: NOW,
    });
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("conflict");
  });

  it("creates Big Table deposit PaymentIntents with automatic capture to avoid 7-day auth expiry", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);

    expect(m.createPaymentIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        captureMethod: "automatic",
        amountCents: 50_000,
        currency: "usd",
      })
    );
  });

  it("settles replay to accepted when webhook already marked automatic-capture deposit applied", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    m.depositRows[0]!.status = "applied";

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("accepted");
    expect(state.proposals[0]!.status).toBe("ACCEPTED");
  });

  it("refunds captured charge via refundCaptured when an automatic-capture deposit arrives after hold loss", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    const eventId = state.proposals[0]!.eventId as string;
    const anchor = state.reservations[0]!;
    await releaseEventHold("venue-1", eventId);

    const prisma = (await import("./database.js")).prisma as Row;
    prisma.reservation = {
      findUnique: async () => ({ venueId: "venue-1", eventId: anchor.eventId }),
    };
    await onEventDepositHeld({ id: "dep1", reservationId: anchor.id, captured: true }, m.deposits);

    expect(m.deposits.refundCaptured).toHaveBeenCalledWith("dep1");
    expect(m.deposits.refund).not.toHaveBeenCalled();
  });

  it("conflicts when an arrangement table belongs to a combination reservation", async () => {
    seed([proposal("p1", TOKEN_A, ["t2", "t3"], { startTime: "18:00", endTime: "22:00" })]);
    state.reservations.push({
      id: "combo-1",
      venueId: "venue-1",
      tableId: "t1",
      combination: { members: [{ tableId: "t1" }, { tableId: "t2" }] },
      date: new Date("2027-01-15T00:00:00.000Z"),
      startTime: new Date("2027-01-16T00:00:00.000Z"),
      endTime: new Date("2027-01-16T02:00:00.000Z"),
      status: "CONFIRMED",
      eventId: null,
      createdAt: NOW,
    });
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("conflict");
  });

  it("checks combination members when looking for conflicting reservation holds", async () => {
    seed([proposal("p1", TOKEN_A, ["t2", "t3"], { startTime: "18:00", endTime: "22:00" })]);
    const holdFindFirst = vi.mocked(tx.reservationHold.findFirst);
    holdFindFirst.mockResolvedValueOnce({ id: "hold-combo" });
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("conflict");
    expect(holdFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { tableId: { in: ["t2", "t3"] } },
            { combination: { members: { some: { tableId: { in: ["t2", "t3"] } } } } },
          ],
        }),
      })
    );
  });

  it.each(["applied", "held"] as const)(
    "refunds and returns conflict when acceptProposal replay loses the hold (%s deposit)",
    async (depositStatus) => {
      const m = makeDeps();
      await acceptProposal(TOKEN_A, m.deps, NOW);
      const eventId = state.proposals[0]!.eventId as string;
      const anchorId = state.reservations[0]!.id as string;
      m.depositRows[0]!.status = depositStatus;

      let replayReads = 0;
      vi.mocked(m.deposits.getByReservationId).mockImplementation(async (id: string) => {
        replayReads += 1;
        // On the replay's second read (right before finalizeEventAccept), the hold is lost.
        if (replayReads === 2 && id === anchorId) {
          for (const r of state.reservations) {
            if (r.eventId === eventId) r.status = "CANCELLED";
          }
        }
        return (m.depositRows.find((d) => d.reservationId === id) ?? null) as never;
      });

      const outcome = await acceptProposal(TOKEN_A, m.deps, NOW);

      expect(outcome).toEqual({ kind: "conflict" });
      if (depositStatus === "applied") {
        expect(m.deposits.refundCaptured).toHaveBeenCalledWith("dep1");
        expect(m.deposits.refund).not.toHaveBeenCalled();
      } else {
        expect(m.deposits.refund).toHaveBeenCalledWith("dep1");
        expect(m.deposits.refundCaptured).not.toHaveBeenCalled();
      }
    }
  );

  it("returns conflict instead of throwing when a proposal has an empty table arrangement", async () => {
    seed([proposal("p1", TOKEN_A, [])]);
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("conflict");
  });
});

describe("declineProposal (#12878)", () => {
  it("declines a sent proposal, saves trimmed note, marks request DECLINED, and frees pending holds", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);
    expect(state.reservations.every((r) => r.status === "PENDING")).toBe(true);

    const outcome = await declineProposal(TOKEN_A, "  Can we move to 7pm?  ", NOW);

    expect(outcome).toEqual({ kind: "declined" });
    expect(state.proposals[0]).toMatchObject({
      status: "DECLINED",
      declineNote: "Can we move to 7pm?",
      eventId: null,
    });
    expect(state.requests[0]!.status).toBe("DECLINED");
    expect(state.reservations.every((r) => r.status === "CANCELLED")).toBe(true);
  });

  it("is idempotent on an already declined proposal and conflicts on accepted", async () => {
    seed([
      proposal("p1", TOKEN_A, ["t1"], { status: "DECLINED" }),
      proposal("p2", TOKEN_B, ["t2"], { status: "ACCEPTED" }),
    ]);

    expect(await declineProposal(TOKEN_A, undefined, NOW)).toEqual({ kind: "declined" });
    expect(await declineProposal(TOKEN_B, undefined, NOW)).toEqual({ kind: "conflict" });
  });

  it("keeps the request open when the guest asks for changes (#14545)", async () => {
    const m = makeDeps();
    await acceptProposal(TOKEN_A, m.deps, NOW);

    const outcome = await declineProposal(TOKEN_A, " 7pm instead? ", NOW, { requestChanges: true });

    expect(outcome).toEqual({ kind: "changes_requested" });
    expect(state.proposals[0]).toMatchObject({
      status: "CHANGES_REQUESTED",
      declineNote: "7pm instead?",
      eventId: null,
    });
    expect(state.requests[0]!.status).toBe("CHANGES_REQUESTED");
    expect(state.reservations.every((r) => r.status === "CANCELLED")).toBe(true);
    // The same link cannot book the terms the guest asked to change, nor answer twice.
    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).not.toBe("payment_required");
    expect(await declineProposal(TOKEN_A, undefined, NOW)).toEqual({ kind: "changes_requested" });
  });

  it("returns expired for a lapsed link and missing for unknown tokens", async () => {
    seed([proposal("p1", TOKEN_A, ["t1"], { expiresAt: new Date("2026-12-31T00:00:00Z") })]);

    expect(await declineProposal(TOKEN_A, undefined, NOW)).toEqual({ kind: "expired" });
    expect(await declineProposal("short", undefined, NOW)).toEqual({ kind: "missing" });
  });
});

describe("Big Table emails and reminders on an answer (#14200, #14201, #14202)", () => {
  /** Mirrors the real queue: one job per id, a repeat is a no-op. */
  const jobs = new Map<string, Row>();
  const schedule = vi.fn(async (jobType: string, payload: Row, delayMs: number, jobId: string) => {
    if (!jobs.has(jobId)) jobs.set(jobId, { jobType, payload, delayMs });
    return jobId;
  });
  const logError = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    jobs.clear();
    schedule.mockClear();
    logError.mockClear();
    setBigTableJobs({ schedule } as never, { error: logError });
  });

  afterEach(() => {
    vi.useRealTimers();
    setBigTableJobs(null, { error: logError });
  });

  const held = async (): Promise<string> => {
    await acceptProposal(TOKEN_A, makeDeps().deps, NOW);
    return state.proposals[0]!.eventId as string;
  };

  const expectedIds = () =>
    [
      "big-table_accepted_p1",
      "big-table_confirmation_p1",
      `event-hold-expiry_${state.proposals[0]!.eventId}`,
      ...state.reservations.flatMap((r) => [`booking-reminder_${r.id}`, `day-of-reminder_${r.id}`]),
    ].sort();

  it("queues one confirmation, one venue notice and reminders for every table across replays", async () => {
    const eventId = await held();

    await finalizeEventAccept("venue-1", eventId);
    await finalizeEventAccept("venue-1", eventId);
    const first = state.reservations[0]!.id;

    expect(state.reservations).toHaveLength(2);
    expect([...jobs.keys()].sort()).toEqual(expectedIds());
    expect(jobs.get(`booking-reminder_${first}`)!.payload).toEqual({
      reservationId: first,
      venueId: "venue-1",
    });
    expect(jobs.get("big-table_confirmation_p1")!.payload).toEqual({
      emailKind: "confirmation",
      venueId: "venue-1",
      id: "p1",
    });
  });

  it("still queues the rest when the first schedule fails", async () => {
    const eventId = await held();
    schedule.mockRejectedValueOnce(new Error("queue down"));

    expect(await finalizeEventAccept("venue-1", eventId)).toBe("accepted");
    expect(jobs.size).toBe(expectedIds().length - 1);
    expect(logError).toHaveBeenCalledOnce();
  });

  describe("on the Postgres queue, jobs commit with the answer", () => {
    const rows = () => tx.scheduledJob.createMany.mock.calls.flatMap((c) => c[0].data);

    beforeEach(() => {
      tx.scheduledJob.createMany.mockReset().mockResolvedValue({ count: 1 });
      setBigTableJobs({ schedule } as never, { error: logError }, { outbox: true });
    });

    it("writes every job inside the accept transaction and schedules nothing afterwards", async () => {
      const eventId = await held();
      await finalizeEventAccept("venue-1", eventId);

      expect(
        rows()
          .map((r) => r.jobKey)
          .sort()
      ).toEqual(expectedIds());
      expect(rows()[0]).toMatchObject({ venueId: "venue-1", status: "PENDING", attempts: 0 });
      expect(tx.scheduledJob.createMany.mock.calls[0]![0].skipDuplicates).toBe(true);
      expect(schedule).not.toHaveBeenCalled();
    });

    it("fails the accept when the jobs cannot be written, so the webhook is redelivered", async () => {
      const eventId = await held();
      tx.scheduledJob.createMany.mockRejectedValueOnce(new Error("insert failed"));

      await expect(finalizeEventAccept("venue-1", eventId)).rejects.toThrow("insert failed");
    });

    it("writes a guest decline's notice inside its transaction, and fails with it", async () => {
      await declineProposal(TOKEN_A, undefined, NOW);
      expect(rows().map((r) => r.jobKey)).toEqual(["big-table_declined_p1"]);

      seed([proposal("p2", TOKEN_B, ["t1"])]);
      tx.scheduledJob.createMany.mockRejectedValueOnce(new Error("insert failed"));
      await expect(declineProposal(TOKEN_B, undefined, NOW)).rejects.toThrow("insert failed");
    });
  });

  it("queues for a free proposal, which settles without a webhook", async () => {
    seed([proposal("p1", TOKEN_A, ["t1", "t2"], { depositCents: 0 })]);
    await acceptProposal(TOKEN_A, makeDeps().deps, NOW);
    expect(jobs.has("big-table_confirmation_p1")).toBe(true);
  });

  it("queues nothing when the hold was lost", async () => {
    const eventId = await held();
    await releaseEventHold("venue-1", eventId);

    expect(await finalizeEventAccept("venue-1", eventId)).toBe("lost");
    expect([...jobs.keys()]).toEqual([`event-hold-expiry_${eventId}`]);
  });

  it("tells the venue about a guest decline once", async () => {
    await declineProposal(TOKEN_A, "too pricey", NOW);
    await declineProposal(TOKEN_A, undefined, NOW);

    expect(schedule).toHaveBeenCalledTimes(1);
    expect(jobs.has("big-table_declined_p1")).toBe(true);
  });

  it("tells the venue about each round of changes, once per proposal sent", async () => {
    const ask = () => declineProposal(TOKEN_A, "7pm?", NOW, { requestChanges: true });
    await ask();
    await ask();
    const first = [...jobs.keys()];
    expect(first).toHaveLength(1);
    expect(first[0]).toMatch(/^big-table_changes-requested_p1_/);

    // Staff revise and send again: the same proposal row under a new link.
    Object.assign(state.proposals[0]!, { status: "SENT", tokenHash: `hash:${TOKEN_B}` });
    await declineProposal(TOKEN_B, "8pm?", NOW, { requestChanges: true });
    expect(jobs.size).toBe(2);
  });

  it("does not report a guest decline for a proposal staff already declined", async () => {
    seed([proposal("p1", TOKEN_A, ["t1"], { status: "DECLINED" })]);
    await declineProposal(TOKEN_A, undefined, NOW);
    expect(schedule).not.toHaveBeenCalled();
  });
});
