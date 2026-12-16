import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- loose in-memory fake rows

const state = vi.hoisted(() => ({
  proposals: [] as Row[],
  reservations: [] as Row[],
  requests: [] as Row[],
  tables: [] as Row[],
  seq: 0,
}));

/** Prisma-ish `where` matcher: equality, `in`, `not`, `notIn`, `gt`, `lte`. Unknown keys are ignored. */
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (!(key in row)) return true;
    const v = row[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(v);
      if ("notIn" in cond) return !cond.notIn.includes(v);
      if ("not" in cond) return v !== cond.not;
      if ("gt" in cond) return v > cond.gt;
      if ("lte" in cond) return v <= cond.lte;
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
  table: {} as Row,
}));

Object.assign(tx.eventProposal, {
  findFirst: async ({ where }: Row) => state.proposals.find((p) => matches(p, where)) ?? null,
  findUniqueOrThrow: async ({ where }: Row) => {
    const p = state.proposals.find((r) => r.id === where.id)!;
    return {
      ...p,
      request: state.requests.find((r) => r.id === p.requestId),
      venue: { currencyCode: "USD" },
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
});
Object.assign(tx.table, {
  findMany: async ({ where }: Row) => state.tables.filter((t) => matches(t, where)),
});

vi.mock("./database.js", () => ({ prisma: {} }));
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
  EVENT_HOLD_MINUTES,
  acceptProposal,
  finalizeEventAccept,
  onEventDepositHeld,
  releaseEventHold,
  setEventAcceptLogger,
  type AcceptDeps,
} from "./eventAccept.js";
import { StripeOperationError } from "./stripe.js";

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
  };
  const deps = {
    payments: { createPaymentIntent },
    deposits,
    retryDelayMs: 0,
  } as unknown as AcceptDeps;
  return { ...deps, createPaymentIntent, deps, depositRows };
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

  it("edge: expired proposal -> expired, no hold", async () => {
    seed([proposal("p1", TOKEN_A, ["t1"], { expiresAt: new Date("2026-12-31T00:00:00Z") })]);
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("expired");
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

  it("a zero deposit accepts straight away", async () => {
    seed([proposal("p1", TOKEN_A, ["t1"], { depositCents: 0 })]);
    const m = makeDeps();

    expect((await acceptProposal(TOKEN_A, m.deps, NOW)).kind).toBe("accepted");
    expect(m.createPaymentIntent).not.toHaveBeenCalled();
    expect(state.proposals[0]!.status).toBe("ACCEPTED");
    expect(state.reservations[0]!.status).toBe("CONFIRMED");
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
