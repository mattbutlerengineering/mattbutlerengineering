import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createLapsedGuestMonitor, dispatchAutoWinBacksForVenue } from "./lapsed-guest-cron.js";
import { getCurrentVenueId } from "./venue-context-store.js";
import type { LapsingGuest } from "@mbe/types";
import type { FastifyBaseLogger } from "fastify";
import type { NotificationDispatcher } from "../notifications/index.js";

function makeLogger(): FastifyBaseLogger {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn(),
    level: "info",
    silent: vi.fn(),
  } as unknown as FastifyBaseLogger;
}

type MockTx = {
  /** `setVenueContext`'s `set_config` call, recorded per transaction. */
  executeRaw: ReturnType<typeof vi.fn>;
  /** `assumeAppRole`'s `SET LOCAL ROLE`, recorded per transaction. */
  executeRawUnsafe: ReturnType<typeof vi.fn>;
  /** The guest query, as invoked on THIS transaction's own client. */
  guestFindMany: ReturnType<typeof vi.fn>;
  /** Cross-venue venue-id read, when this transaction is `getAllVenueIds`. */
  queryRaw: ReturnType<typeof vi.fn>;
};

/**
 * Fake Prisma client mirroring `venue-scoped-prisma.test.ts`'s shape:
 * `$transaction` hands its callback a fresh `tx` whose `$executeRaw` and
 * `guest.findMany` are per-transaction spies, pushed onto `txs` in call
 * order. That is what lets these tests prove the transaction BOUNDARY —
 * `findGuestsForVenue` must issue `setVenueContext`'s `set_config` and the
 * guest query against the SAME `tx` (ADR-026 §4), because a `set_config(...,
 * true)` is transaction-scoped and evaporates outside it.
 *
 * `bareGuestFindMany` is the top-level, non-transacted `guest` delegate. It
 * must never be called: a guest query issued there would run outside the
 * transaction that set `app.venue_id` — precisely the ADR-026 part 6 bug
 * documented in `../middleware/venue-context.ts`.
 *
 * The venue-list read is asserted on `$queryRaw`, not on a model delegate:
 * it is not venue-scopable by construction, so it goes through ADR-026 §3's
 * `app_cross_venue_venues()` escape hatch (issue #5369) instead of
 * `prisma.venue.findMany`. `bareVenueFindMany` must never be called — a bare
 * delegate read is exactly the owner-bypass-dependent shape this replaced.
 */
function makePrisma(
  overrides: {
    queryRawVenueIds?: ReturnType<typeof vi.fn>;
    guestFindMany?: ReturnType<typeof vi.fn>;
  } = {}
) {
  const queryRawVenueIds =
    overrides.queryRawVenueIds ?? vi.fn().mockResolvedValue([{ id: "venue-1" }]);
  const bareVenueFindMany = vi.fn().mockResolvedValue([]);
  // Shared implementation behind every per-transaction guest spy: controls
  // what the scan reads, and records the query arguments once, regardless of
  // which venue's transaction issued it.
  const guestFindMany = overrides.guestFindMany ?? vi.fn().mockResolvedValue([]);
  // `ReturnType<typeof vi.fn>` is `Mock<Procedure | Constructable>`, which TS
  // won't let us invoke directly — narrow it once, here, to the call shape a
  // Prisma delegate method actually has.
  const callGuestFindMany = guestFindMany as unknown as (...args: unknown[]) => Promise<unknown>;
  const callQueryRawVenueIds = queryRawVenueIds as unknown as (
    ...args: unknown[]
  ) => Promise<unknown>;
  const bareGuestFindMany = vi.fn().mockResolvedValue([]);
  const txs: MockTx[] = [];

  const $transaction = vi.fn(async (fn: (tx: unknown) => unknown) => {
    const executeRaw = vi.fn().mockResolvedValue(0);
    const executeRawUnsafe = vi.fn().mockResolvedValue(0);
    const txGuestFindMany = vi.fn((...args: unknown[]) => callGuestFindMany(...args));
    const queryRaw = vi.fn((...args: unknown[]) => callQueryRawVenueIds(...args));
    txs.push({ executeRaw, executeRawUnsafe, guestFindMany: txGuestFindMany, queryRaw });
    return fn({
      $executeRaw: executeRaw,
      $executeRawUnsafe: executeRawUnsafe,
      $queryRaw: queryRaw,
      venue: { findUnique: vi.fn().mockResolvedValue(null) },
      guest: { findMany: txGuestFindMany },
      // No guest here is booked to come back.
      reservation: { findMany: vi.fn().mockResolvedValue([]) },
    });
  });

  const client = {
    venue: { findMany: bareVenueFindMany },
    guest: { findMany: bareGuestFindMany },
    $queryRaw: queryRawVenueIds,
    $transaction,
  };

  return {
    client,
    $transaction,
    queryRawVenueIds,
    guestFindMany,
    bareVenueFindMany,
    bareGuestFindMany,
    txs,
  };
}

/** Long enough for the 0ms startup timer plus the scan's own microtasks. */
const SCAN_SETTLE_MS = 10;

/** Comfortably past a 50ms interval, to prove `stop()` cancelled it. */
const PAST_NEXT_INTERVAL_MS = 120;

/** Runs one full scan cycle against a monitor built from `prisma`. */
async function runOneScan(prisma: unknown): Promise<FastifyBaseLogger> {
  const monitor = createLapsedGuestMonitor({
    prisma: prisma as never,
    emitLapsingGuests: vi.fn(),
    startupDelayMs: 0,
    intervalMs: 100,
  });
  const log = makeLogger();

  monitor.start(log);
  await vi.advanceTimersByTimeAsync(SCAN_SETTLE_MS);
  monitor.stop();

  return log;
}

describe("createLapsedGuestMonitor (prisma interface)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("queries venues and guests using prisma client", async () => {
    const { client, queryRawVenueIds, guestFindMany } = makePrisma();

    await runOneScan(client);

    expect(queryRawVenueIds).toHaveBeenCalledTimes(1);
    expect(guestFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ venueId: "venue-1", visitCount: { gte: 3 } }),
      })
    );
  });

  it("sets app.venue_id via set_config on the SAME transaction as the guest query, before it runs (ADR-026 §4)", async () => {
    const { client, txs, bareGuestFindMany } = makePrisma();

    await runOneScan(client);

    // One guest-scan transaction per venue. The venue-list read is its own
    // transaction and is not one of these.
    const scanTxs = txs.filter((tx) => tx.guestFindMany.mock.calls.length > 0);
    expect(scanTxs).toHaveLength(1);
    const tx = scanTxs[0];
    if (!tx) throw new Error("expected the venue scan to open a transaction");

    // The guest query ran on the transaction client, never on the bare
    // singleton — a bare call would run outside the transaction whose
    // `set_config` scoped it.
    expect(tx.guestFindMany).toHaveBeenCalledTimes(1);
    expect(bareGuestFindMany).not.toHaveBeenCalled();

    // `assumeAppRole` then `setVenueContext`'s parameterized `set_config`.
    // The venue id arrives as a bound value, never interpolated into SQL.
    expect(tx.executeRawUnsafe).toHaveBeenCalledWith('SET LOCAL ROLE "app_reservations"');
    const roleOrder = tx.executeRawUnsafe.mock.invocationCallOrder[0] ?? Infinity;
    expect(tx.executeRaw).toHaveBeenCalledTimes(1);
    const call = tx.executeRaw.mock.calls[0];
    if (!call) throw new Error("expected a set_config call on the transaction");
    const [strings, ...values] = call as [string[], ...unknown[]];
    expect(strings.join("")).toContain("set_config('app.venue_id'");
    expect(values).toEqual(["venue-1"]);

    // Ordering: the role statement, then `set_config`, then the guest query.
    const setConfigOrder = tx.executeRaw.mock.invocationCallOrder[0] ?? Infinity;
    expect(roleOrder).toBeLessThan(setConfigOrder);
    const guestQueryOrder = tx.guestFindMany.mock.invocationCallOrder[0] ?? -Infinity;
    expect(setConfigOrder).toBeLessThan(guestQueryOrder);
  });

  it("scopes each venue to its OWN transaction, each carrying that venue's id", async () => {
    const { client, txs } = makePrisma({
      queryRawVenueIds: vi.fn().mockResolvedValue([{ id: "venue-1" }, { id: "venue-2" }]),
    });

    await runOneScan(client);

    // Two venues, two independent scan transactions — a single shared
    // transaction would make one venue's `set_config` overwrite the other's.
    const scanTxs = txs.filter((tx) => tx.guestFindMany.mock.calls.length > 0);
    expect(scanTxs).toHaveLength(2);
    const venueIds = scanTxs.map((tx) => tx.executeRaw.mock.calls[0]?.[1]);
    expect(venueIds).toEqual(expect.arrayContaining(["venue-1", "venue-2"]));

    // Each transaction issued exactly one guest query, after its own
    // `set_config`.
    for (const tx of scanTxs) {
      expect(tx.executeRaw).toHaveBeenCalledTimes(1);
      expect(tx.guestFindMany).toHaveBeenCalledTimes(1);
      const setConfigOrder = tx.executeRaw.mock.invocationCallOrder[0] ?? Infinity;
      const guestQueryOrder = tx.guestFindMany.mock.invocationCallOrder[0] ?? -Infinity;
      expect(setConfigOrder).toBeLessThan(guestQueryOrder);
    }
  });

  it("reads the venue list through the cross-venue escape hatch inside a transaction that assumes app_reservations first", async () => {
    const { client, queryRawVenueIds, bareVenueFindMany, $transaction, txs } = makePrisma();

    await runOneScan(client);

    // `venues` is keyed on the row's own id, so there is no single venue id
    // to scope this read to — it goes through `app_cross_venue_venues()`
    // after SET LOCAL ROLE (issue #5369). A bare delegate read would be the
    // owner-bypass shape.
    const listTxs = txs.filter((tx) => tx.queryRaw.mock.calls.length > 0);
    expect(listTxs).toHaveLength(1);
    const listTx = listTxs[0];
    if (!listTx) throw new Error("expected the venue-list transaction");
    expect(listTx.executeRawUnsafe).toHaveBeenCalledWith('SET LOCAL ROLE "app_reservations"');
    const roleOrder = listTx.executeRawUnsafe.mock.invocationCallOrder[0] ?? Infinity;
    const queryOrder = listTx.queryRaw.mock.invocationCallOrder[0] ?? -Infinity;
    expect(roleOrder).toBeLessThan(queryOrder);
    const [strings] = (queryRawVenueIds.mock.calls[0] ?? []) as [string[]];
    expect(strings?.join("")).toContain("app_cross_venue_venues()");
    expect(bareVenueFindMany).not.toHaveBeenCalled();
    expect(queryRawVenueIds).toHaveBeenCalledTimes(1);
    // Venue list plus one per-venue guest scan.
    expect($transaction).toHaveBeenCalledTimes(2);
  });

  it("logs when lapsing guests are found via prisma", async () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS);

    // Guest with visits that trigger lapse detection
    const lapsingGuest = {
      id: "g-1",
      name: "Jane",
      email: "jane@example.com",
      phone: null,
      communicationPreference: "both",
      reservations: [
        { startTime: daysAgo(35) },
        { startTime: daysAgo(28) },
        { startTime: daysAgo(21) },
      ],
    };

    const { client } = makePrisma({
      guestFindMany: vi.fn().mockResolvedValue([lapsingGuest]),
    });

    const log = await runOneScan(client);

    expect(log.info).toHaveBeenCalledWith(
      { venueId: "venue-1", count: 1 },
      "lapsed guest scan: found lapsing guests"
    );
  });

  it("logs error when prisma query throws", async () => {
    const err = new Error("db failure");
    const { client } = makePrisma({
      queryRawVenueIds: vi.fn().mockRejectedValue(err),
    });

    const log = await runOneScan(client);

    expect(log.error).toHaveBeenCalledWith({ err }, "lapsed guest scan: error");
  });

  it("stop() prevents further scans from running", async () => {
    const { client, queryRawVenueIds } = makePrisma();
    const monitor = createLapsedGuestMonitor({
      prisma: client as never,
      emitLapsingGuests: vi.fn(),
      startupDelayMs: 0,
      intervalMs: 50,
    });
    const log = makeLogger();

    monitor.start(log);
    await vi.advanceTimersByTimeAsync(SCAN_SETTLE_MS);
    monitor.stop();

    const callsAfterStop = queryRawVenueIds.mock.calls.length;
    await vi.advanceTimersByTimeAsync(PAST_NEXT_INTERVAL_MS);
    expect(queryRawVenueIds.mock.calls.length).toBe(callsAfterStop);
  });

  it("guest query selects required fields and filters by COMPLETED reservations", async () => {
    const { client, guestFindMany } = makePrisma();

    await runOneScan(client);

    const call = guestFindMany.mock.calls[0]?.[0];
    if (!call) throw new Error("expected a guest.findMany call");
    expect(call.select).toMatchObject({
      id: true,
      name: true,
      email: true,
      phone: true,
      communicationPreference: true,
      reservations: expect.objectContaining({
        where: { status: "COMPLETED" },
        select: { startTime: true, eventId: true },
      }),
    });
  });
});

describe("createLapsedGuestMonitor — concurrent scanning", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("scans all venues concurrently (Promise.allSettled — one failure does not abort others)", async () => {
    const order: string[] = [];

    const getVenueIds = vi.fn<() => Promise<string[]>>().mockResolvedValue(["v1", "v2", "v3"]);
    const runScan = vi
      .fn<(venueId: string) => Promise<LapsingGuest[]>>()
      .mockImplementation((venueId) => {
        if (venueId === "v2") {
          return Promise.reject(new Error("v2 db error"));
        }
        return new Promise((resolve) => {
          setTimeout(() => {
            order.push(venueId);
            resolve([]);
          }, 10);
        });
      });

    const log = makeLogger();
    const monitor = createLapsedGuestMonitor({
      getVenueIds,
      runScan,
      startupDelayMs: 0,
      intervalMs: 10000,
    });

    monitor.start(log);
    // Advance long enough for all concurrent scans to finish (all 10ms timers + buffer)
    await vi.advanceTimersByTimeAsync(50);
    monitor.stop();

    // All three scans were launched (v2 rejects, v1 and v3 succeed)
    expect(runScan).toHaveBeenCalledTimes(3);
    // v1 and v3 both completed despite v2 failing
    expect(order).toContain("v1");
    expect(order).toContain("v3");
    // v2's error was logged individually, not swallowed
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "v2", err: expect.any(Error) }),
      "lapsed guest scan: venue error"
    );
    // The top-level scan did NOT error (allSettled absorbs individual failures)
    expect(log.error).not.toHaveBeenCalledWith(
      expect.objectContaining({}),
      "lapsed guest scan: error"
    );
  });

  it("logs per-venue error individually without aborting sibling scans", async () => {
    const getVenueIds = vi.fn<() => Promise<string[]>>().mockResolvedValue(["va", "vb"]);
    const runScan = vi
      .fn<(venueId: string) => Promise<LapsingGuest[]>>()
      .mockImplementation((venueId) => {
        if (venueId === "va") return Promise.reject(new Error("va failure"));
        return Promise.resolve([]);
      });

    const log = makeLogger();
    const monitor = createLapsedGuestMonitor({
      getVenueIds,
      runScan,
      startupDelayMs: 0,
      intervalMs: 10000,
    });

    monitor.start(log);
    await vi.advanceTimersByTimeAsync(20);
    monitor.stop();

    // vb was still scanned even though va failed
    expect(runScan).toHaveBeenCalledWith("vb");
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "va" }),
      "lapsed guest scan: venue error"
    );
    // No top-level crash
    expect(log.error).not.toHaveBeenCalledWith(expect.anything(), "lapsed guest scan: error");
  });
});

// Retain legacy callback-based tests for the function signature (backwards-compat reference)
function makeDeps(overrides: Partial<Parameters<typeof createLapsedGuestMonitor>[0]> = {}) {
  return {
    getVenueIds: vi.fn<() => Promise<string[]>>().mockResolvedValue(["venue-1"]),
    runScan: vi.fn<(venueId: string) => Promise<LapsingGuest[]>>().mockResolvedValue([]),
    startupDelayMs: 0,
    intervalMs: 100,
    ...overrides,
  };
}

describe("createLapsedGuestMonitor (legacy callback interface)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("calls runScan for each venue after startup", async () => {
    const deps = makeDeps({ startupDelayMs: 0 });
    const log = makeLogger();
    const monitor = createLapsedGuestMonitor(deps);

    monitor.start(log);
    await vi.advanceTimersByTimeAsync(10);
    monitor.stop();

    expect(deps.getVenueIds).toHaveBeenCalledTimes(1);
    expect(deps.runScan).toHaveBeenCalledWith("venue-1");
  });

  it("logs when lapsing guests are found", async () => {
    const lapsingGuest = { guestId: "g-1" } as LapsingGuest;
    const deps = makeDeps({
      startupDelayMs: 0,
      runScan: vi.fn().mockResolvedValue([lapsingGuest]),
    });
    const log = makeLogger();
    const monitor = createLapsedGuestMonitor(deps);

    monitor.start(log);
    await vi.advanceTimersByTimeAsync(10);
    monitor.stop();

    expect(log.info).toHaveBeenCalledWith(
      { venueId: "venue-1", count: 1 },
      "lapsed guest scan: found lapsing guests"
    );
  });

  it("logs error when scan throws", async () => {
    const err = new Error("db failure");
    const deps = makeDeps({
      startupDelayMs: 0,
      getVenueIds: vi.fn().mockRejectedValue(err),
    });
    const log = makeLogger();
    const monitor = createLapsedGuestMonitor(deps);

    monitor.start(log);
    await vi.advanceTimersByTimeAsync(10);
    monitor.stop();

    expect(log.error).toHaveBeenCalledWith({ err }, "lapsed guest scan: error");
  });

  it("stop() prevents further scans from running", async () => {
    const runScan = vi.fn<(venueId: string) => Promise<LapsingGuest[]>>().mockResolvedValue([]);
    const deps = makeDeps({ startupDelayMs: 0, intervalMs: 50, runScan });
    const log = makeLogger();
    const monitor = createLapsedGuestMonitor(deps);

    monitor.start(log);
    await vi.advanceTimersByTimeAsync(10);
    monitor.stop();

    const callsAfterStop = runScan.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120);
    expect(runScan.mock.calls.length).toBe(callsAfterStop);
  });

  it("ignores duplicate start() calls without leaking timers", async () => {
    const deps = makeDeps({ startupDelayMs: 0, intervalMs: 100 });
    const log = makeLogger();
    const monitor = createLapsedGuestMonitor(deps);

    monitor.start(log);
    monitor.start(log);
    await vi.advanceTimersByTimeAsync(SCAN_SETTLE_MS);
    monitor.stop();

    expect(deps.getVenueIds).toHaveBeenCalledTimes(1);
  });

  it("skips overlapping scan ticks while a previous scan is still in flight", async () => {
    let releaseFirstScan!: (ids: string[]) => void;
    const getVenueIds = vi
      .fn<() => Promise<string[]>>()
      .mockImplementationOnce(
        () =>
          new Promise<string[]>((resolve) => {
            releaseFirstScan = resolve;
          })
      )
      .mockResolvedValue(["venue-1"]);
    const deps = makeDeps({ startupDelayMs: 0, intervalMs: 50, getVenueIds });
    const log = makeLogger();
    const monitor = createLapsedGuestMonitor(deps);

    monitor.start(log);
    await vi.advanceTimersByTimeAsync(SCAN_SETTLE_MS);
    expect(getVenueIds).toHaveBeenCalledTimes(1);

    // Advance past two interval ticks while the first scan is still pending.
    await vi.advanceTimersByTimeAsync(120);
    expect(getVenueIds).toHaveBeenCalledTimes(1);

    releaseFirstScan(["venue-1"]);
    await vi.advanceTimersByTimeAsync(SCAN_SETTLE_MS);
    await vi.advanceTimersByTimeAsync(20);
    monitor.stop();

    expect(getVenueIds).toHaveBeenCalledTimes(2);
  });
});

describe("dispatchAutoWinBacksForVenue (#12879)", () => {
  const makeLapsing = (guestId: string, over: Partial<LapsingGuest> = {}): LapsingGuest => ({
    guestId,
    name: `Guest ${guestId}`,
    email: `${guestId}@example.com`,
    phone: null,
    communicationPreference: "both",
    avgFrequencyDays: 7,
    daysSinceLastVisit: 21,
    canReceiveWinBack: true,
    daysOverdue: 7,
    ...over,
  });

  function makeAutoPrisma(
    venue: unknown,
    guests: unknown[],
    upcoming: unknown[] = [],
    winBacks: unknown[] = []
  ) {
    const reservationFindMany = vi.fn().mockResolvedValue(upcoming);
    const venueFindUnique = vi
      .fn()
      .mockResolvedValue({ ianaTimezone: "UTC", ...(venue as Record<string, unknown>) });
    const guestFindMany = vi.fn().mockResolvedValue(guests);
    const $transaction = vi.fn(async (fn: (tx: unknown) => unknown) =>
      fn({
        $executeRaw: vi.fn().mockResolvedValue(0),
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        $queryRaw: vi.fn().mockResolvedValue([{ id: "v1" }]),
        venue: { findUnique: venueFindUnique },
        guest: { findMany: guestFindMany },
        reservation: {
          findMany: reservationFindMany,
          findFirst: vi.fn().mockResolvedValue({ locale: "fr-CA" }),
        },
        guestWinBack: { findMany: vi.fn().mockResolvedValue(winBacks) },
      })
    );
    return {
      client: { $transaction } as never,
      venueFindUnique,
      guestFindMany,
      reservationFindMany,
    };
  }

  it("does nothing when venue.settings.autoWinBackEnabled is absent or false", async () => {
    const { client, guestFindMany } = makeAutoPrisma(
      { name: "Oak", slug: "oak", settings: { autoWinBackEnabled: false } },
      []
    );
    const port = {
      smsEnabled: true,
      sendWinBack: vi.fn(),
      sendWinBackSms: vi.fn(),
    } as unknown as NotificationDispatcher;

    const result = await dispatchAutoWinBacksForVenue(client, "v1", [makeLapsing("g1")], port);

    expect(result).toEqual({
      enabled: false,
      sent: 0,
      skipped: 0,
      cooldown: 0,
      failed: 0,
      unavailable: 0,
    });
    expect(guestFindMany).not.toHaveBeenCalled();
    expect(port.sendWinBack).not.toHaveBeenCalled();
  });

  it("sends as the venue, so a text gets its country code (#14734)", async () => {
    const { client } = makeAutoPrisma(
      { name: "Oak", slug: "oak", settings: { autoWinBackEnabled: true } },
      [
        {
          id: "away",
          venueId: "v1",
          name: "away",
          email: null,
          phone: "0412 345 678",
          communicationPreference: "sms_only",
          unsubscribed: false,
          visitCount: 4,
          noShowCount: 0,
        },
      ]
    );
    const venuesSeen: (string | null)[] = [];
    const sendWinBackSms = vi.fn(async () => {
      venuesSeen.push(getCurrentVenueId());
    });
    const port = { smsEnabled: true, sendWinBackSms } as unknown as NotificationDispatcher;

    await dispatchAutoWinBacksForVenue(client, "v1", [makeLapsing("away")], port, makeLogger(), {
      winBackDeps: {
        now: () => new Date("2026-12-20T12:00:00Z"),
        claim: vi.fn().mockResolvedValue({ claimed: true, previousClaimedAt: null }),
        markSent: vi.fn().mockResolvedValue(undefined),
        release: vi.fn(),
      },
    });

    expect(venuesSeen).toEqual(["v1"]);
  });

  it("leaves out guests already booked to come back, by guest record, email or phone", async () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const guest = (id: string, email: string | null, phone: string | null) => ({
      id,
      venueId: "v1",
      name: id,
      email,
      phone,
      communicationPreference: "both",
      unsubscribed: false,
      visitCount: 4,
      noShowCount: 0,
    });
    const { client, reservationFindMany } = makeAutoPrisma(
      { name: "Oak", slug: "oak", settings: { autoWinBackEnabled: true } },
      [
        guest("linked", "linked@example.com", null),
        guest("widget", "widget@example.com", null),
        guest("phone", "phone@example.com", "+15550001111"),
        guest("away", "away@example.com", null),
      ],
      // The public widget stores contact details without linking the guest record.
      [
        { guestId: "linked", guestEmail: null, guestPhone: null },
        { guestId: null, guestEmail: "Widget@Example.com", guestPhone: null },
        { guestId: null, guestEmail: "other@example.com", guestPhone: "+15550001111" },
      ].map((contact) => ({
        ...contact,
        status: "PENDING",
        startTime: new Date("2026-12-27T19:00:00Z"),
      }))
    );
    const sendWinBack = vi.fn().mockResolvedValue(undefined);
    const port = { smsEnabled: true, sendWinBack } as unknown as NotificationDispatcher;

    await dispatchAutoWinBacksForVenue(
      client,
      "v1",
      ["linked", "widget", "phone", "away"].map((id) => makeLapsing(id)),
      port,
      makeLogger(),
      {
        winBackDeps: {
          now: () => now,
          claim: vi.fn().mockResolvedValue({ claimed: true, previousClaimedAt: null }),
          markSent: vi.fn().mockResolvedValue(undefined),
          release: vi.fn(),
        },
      }
    );

    expect(sendWinBack.mock.calls.map(([input]) => input.guestEmail)).toEqual(["away@example.com"]);
    expect(reservationFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          venueId: "v1",
          status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
          // Back to the longest usual gap doubled: 14 days.
          startTime: { gt: new Date("2026-12-06T12:00:00Z") },
        }),
      })
    );
  });

  it("matches a booking's phone however it was typed, and never on a blank contact (#14395)", async () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const guest = (id: string, phone: string) => ({
      id,
      venueId: "v1",
      name: id,
      email: id === "blank" ? "blank@example.com" : null,
      phone,
      communicationPreference: "both",
      unsubscribed: false,
      visitCount: 4,
      noShowCount: 0,
    });
    const booking = (guestPhone: string) => ({
      guestId: null,
      guestEmail: null,
      guestPhone,
      status: "CONFIRMED",
      startTime: new Date("2026-12-13T19:00:00Z"),
    });
    const { client, reservationFindMany } = makeAutoPrisma(
      { name: "Oak", slug: "oak", settings: { autoWinBackEnabled: true } },
      [guest("typed", "5551234567"), guest("blank", ""), guest("away", "5559990000")],
      [booking("(555) 123-4567"), booking("")]
    );
    const claim = vi.fn().mockResolvedValue({ claimed: true, previousClaimedAt: null });

    await dispatchAutoWinBacksForVenue(
      client,
      "v1",
      ["typed", "blank", "away"].map((id) => makeLapsing(id)),
      {
        smsEnabled: true,
        sendWinBack: vi.fn().mockResolvedValue(undefined),
        sendWinBackSms: vi.fn().mockResolvedValue(undefined),
      } as unknown as NotificationDispatcher,
      makeLogger(),
      {
        winBackDeps: {
          now: () => now,
          claim,
          markSent: vi.fn().mockResolvedValue(undefined),
          release: vi.fn(),
        },
      }
    );

    expect(claim.mock.calls.map(([, guestId]) => guestId)).toEqual(["blank", "away"]);
    // Bookings keep the number as typed, so the query cannot narrow by it.
    expect(reservationFindMany.mock.calls[0]![0].where.OR).toContainEqual({
      guestPhone: { not: null },
    });
  });

  it("leaves out guests who dined recently though no visit was counted for them (#14395)", async () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const ids = ["unfinished", "widget", "longAgo", "unpaid"];
    const booking = (id: string, status: string, startTime: string, linked = false) => ({
      guestId: linked ? id : null,
      guestEmail: `${id}@example.com`,
      guestPhone: null,
      status,
      startTime: new Date(startTime),
    });
    const { client } = makeAutoPrisma(
      { name: "Oak", slug: "oak", settings: { autoWinBackEnabled: true } },
      ids.map((id) => ({
        id,
        venueId: "v1",
        name: id,
        email: `${id}@example.com`,
        phone: null,
        communicationPreference: "both",
        unsubscribed: false,
        visitCount: 4,
        noShowCount: 0,
      })),
      [
        // Seated last week; nobody marked the visit complete.
        booking("unfinished", "CONFIRMED", "2026-12-13T19:00:00Z", true),
        // Completed, but the widget did not link it to the guest record.
        booking("widget", "COMPLETED", "2026-12-13T19:00:00Z"),
        // Outside this guest's own window of 14 days; another guest's is longer.
        booking("longAgo", "CONFIRMED", "2026-12-01T19:00:00Z"),
        // Never confirmed, so nobody came.
        booking("unpaid", "PENDING", "2026-12-13T19:00:00Z"),
      ]
    );
    const sendWinBack = vi.fn().mockResolvedValue(undefined);

    await dispatchAutoWinBacksForVenue(
      client,
      "v1",
      ids.map((id) => makeLapsing(id, id === "widget" ? { avgFrequencyDays: 30 } : {})),
      { smsEnabled: true, sendWinBack } as unknown as NotificationDispatcher,
      makeLogger(),
      {
        winBackDeps: {
          now: () => now,
          claim: vi.fn().mockResolvedValue({ claimed: true, previousClaimedAt: null }),
          markSent: vi.fn().mockResolvedValue(undefined),
          release: vi.fn(),
        },
      }
    );

    expect(sendWinBack.mock.calls.map(([input]) => input.guestEmail)).toEqual([
      "longAgo@example.com",
      "unpaid@example.com",
    ]);
  });

  it("dispatches email + SMS fallback when opted in, respecting unsubscribed, cooldown, and send-attempt cap", async () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const guests = [
      {
        id: "g-unsub",
        venueId: "v1",
        name: "Cara",
        email: "cara@example.com",
        phone: null,
        communicationPreference: "both",
        unsubscribed: true,
        visitCount: 4,
        noShowCount: 0,
      },
      {
        id: "g-cool",
        venueId: "v1",
        name: "Dan",
        email: "dan@example.com",
        phone: null,
        communicationPreference: "both",
        unsubscribed: false,
        visitCount: 4,
        noShowCount: 0,
      },
      {
        id: "g-email",
        venueId: "v1",
        name: "Ada",
        email: "ada@example.com",
        phone: null,
        communicationPreference: "both",
        unsubscribed: false,
        visitCount: 4,
        noShowCount: 0,
      },
      {
        id: "g-phone",
        venueId: "v1",
        name: "Ben",
        email: null,
        phone: "+15550001111",
        communicationPreference: "both",
        unsubscribed: false,
        visitCount: 5,
        noShowCount: 0,
      },
      {
        id: "g-capped-out",
        venueId: "v1",
        name: "Eve",
        email: "eve@example.com",
        phone: null,
        communicationPreference: "both",
        unsubscribed: false,
        visitCount: 5,
        noShowCount: 0,
      },
    ];
    const { client } = makeAutoPrisma(
      { name: "The Oak Table", slug: "the-oak-table", settings: { autoWinBackEnabled: true } },
      guests
    );
    const sendWinBack = vi.fn().mockResolvedValue(undefined);
    const sendWinBackSms = vi.fn().mockResolvedValue(undefined);
    const port = {
      smsEnabled: true,
      sendWinBack,
      sendWinBackSms,
    } as unknown as NotificationDispatcher;
    const claim = vi.fn(async (_vid: string, gid: string) =>
      gid === "g-cool"
        ? { claimed: false as const, claimedAt: now, sentAt: now }
        : { claimed: true as const, previousClaimedAt: null }
    );
    const markSent = vi.fn().mockResolvedValue(undefined);

    const result = await dispatchAutoWinBacksForVenue(
      client,
      "v1",
      [
        makeLapsing("g-unsub"),
        makeLapsing("g-cool"),
        makeLapsing("g-email"),
        makeLapsing("g-phone"),
        makeLapsing("g-capped-out"),
      ],
      port,
      makeLogger(),
      { maxPerRun: 2, winBackDeps: { claim, markSent, release: vi.fn(), now: () => now } }
    );

    // Skipped (g-unsub) and cooldown (g-cool) do NOT consume the 2-send budget, so g-email and g-phone
    // both send while g-capped-out is stopped by maxPerRun: 2.
    expect(result).toEqual({
      enabled: true,
      sent: 2,
      skipped: 1,
      cooldown: 1,
      failed: 0,
      unavailable: 0,
    });
    expect(sendWinBack).toHaveBeenCalledOnce();
    expect(sendWinBack).toHaveBeenCalledWith(
      expect.objectContaining({ guestEmail: "ada@example.com", venueSlug: "the-oak-table" }),
      "both"
    );
    expect(sendWinBackSms).toHaveBeenCalledOnce();
    expect(sendWinBackSms).toHaveBeenCalledWith(
      expect.objectContaining({ guestPhone: "+15550001111", venueSlug: "the-oak-table" }),
      "both"
    );
    expect(markSent).toHaveBeenCalledTimes(2);
    const french = expect.objectContaining({ locale: "fr-CA" });
    expect(sendWinBack).toHaveBeenCalledWith(french, expect.any(String));
    expect(sendWinBackSms).toHaveBeenCalledWith(french, expect.any(String));
  });

  it("messages a guest once each time they drift away, however long they stay away (#14372)", async () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const row = (id: string) => ({
      id,
      venueId: "v1",
      name: id,
      email: `${id}@example.com`,
      phone: null,
      communicationPreference: "both",
      unsubscribed: false,
      visitCount: 4,
      noShowCount: 0,
    });
    // Everyone last visited 40 days ago (10 November).
    const messaged = Array.from({ length: 150 }, (_, i) => `messaged-${i}`);
    const ids = [...messaged, "unconfirmed", "before-visit", "never"];
    const winBack = (guestId: string, claimedAt: string, sentAt: string | null) => ({
      guestId,
      claimedAt: new Date(claimedAt),
      sentAt: sentAt ? new Date(sentAt) : null,
    });
    const { client, guestFindMany } = makeAutoPrisma(
      { name: "Oak", slug: "oak", settings: { autoWinBackEnabled: true } },
      [],
      [],
      [
        ...messaged.map((id) => winBack(id, "2026-12-01T12:00:00Z", "2026-12-01T12:00:01Z")),
        winBack("unconfirmed", "2026-12-01T12:00:00Z", null),
        winBack("before-visit", "2026-10-01T12:00:00Z", "2026-10-01T12:00:01Z"),
      ]
    );
    guestFindMany.mockImplementation(async ({ where }) => where.id.in.map(row));
    const sendWinBack = vi.fn().mockResolvedValue(undefined);

    await dispatchAutoWinBacksForVenue(
      client,
      "v1",
      ids.map((id) => makeLapsing(id, { daysSinceLastVisit: 40 })),
      { smsEnabled: true, sendWinBack } as unknown as NotificationDispatcher,
      makeLogger(),
      {
        winBackDeps: {
          now: () => now,
          claim: vi.fn().mockResolvedValue({ claimed: true, previousClaimedAt: null }),
          markSent: vi.fn().mockResolvedValue(undefined),
          release: vi.fn(),
        },
      }
    );

    expect(sendWinBack.mock.calls.map(([input]) => input.guestEmail)).toEqual([
      "before-visit@example.com",
      "never@example.com",
    ]);
  });

  it("preserves lapsing priority order when guest.findMany returns rows out of order", async () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const makeRow = (id: string, email: string) => ({
      id,
      venueId: "v1",
      name: `Guest ${id}`,
      email,
      phone: null,
      communicationPreference: "both" as const,
      unsubscribed: false,
      visitCount: 4,
      noShowCount: 0,
    });
    // DB returns rows in reverse order relative to lapsing priority [g1, g2, g3].
    const { client } = makeAutoPrisma(
      { name: "The Oak Table", slug: "the-oak-table", settings: { autoWinBackEnabled: true } },
      [
        makeRow("g3", "g3@example.com"),
        makeRow("g2", "g2@example.com"),
        makeRow("g1", "g1@example.com"),
      ]
    );
    const sendWinBack = vi.fn().mockResolvedValue(undefined);
    const port = {
      smsEnabled: true,
      sendWinBack,
      sendWinBackSms: vi.fn(),
    } as unknown as NotificationDispatcher;
    const claim = vi.fn().mockResolvedValue({ claimed: true as const, previousClaimedAt: null });

    const result = await dispatchAutoWinBacksForVenue(
      client,
      "v1",
      [makeLapsing("g1"), makeLapsing("g2"), makeLapsing("g3")],
      port,
      makeLogger(),
      { maxPerRun: 1, winBackDeps: { claim, markSent: vi.fn(), release: vi.fn(), now: () => now } }
    );

    expect(result.sent).toBe(1);
    expect(sendWinBack).toHaveBeenCalledOnce();
    expect(sendWinBack).toHaveBeenCalledWith(
      expect.objectContaining({ guestEmail: "g1@example.com" }),
      "both"
    );
  });

  describe("by the venue's clock (#14910)", () => {
    const guest = {
      id: "g1",
      venueId: "v1",
      name: "Jane",
      email: "g1@example.com",
      phone: null,
      communicationPreference: "both",
      unsubscribed: false,
      visitCount: 4,
      noShowCount: 0,
    };
    const venue = {
      name: "Oak",
      slug: "oak",
      ianaTimezone: "America/Los_Angeles",
      settings: { autoWinBackEnabled: true },
    };
    const deps = () => ({
      claim: vi.fn().mockResolvedValue({ claimed: true, previousClaimedAt: null }),
      markSent: vi.fn().mockResolvedValue(undefined),
      release: vi.fn(),
    });

    it.each([
      ["3 AM", "2026-12-20T11:00:00Z", "2026-12-20T17:00:00Z"],
      ["8:59 AM", "2026-12-20T16:59:00Z", "2026-12-20T17:00:00Z"],
      ["8 PM", "2026-12-21T04:00:00Z", "2026-12-21T17:00:00Z"],
      // Clocks go forward at 2 AM on March 14, so 9 AM comes an hour sooner.
      ["8 PM before the clocks change", "2027-03-14T04:00:00Z", "2027-03-14T16:00:00Z"],
    ])("sends nothing at %s and names 9 AM as the next time", async (_label, at, next) => {
      const sendWinBack = vi.fn();
      const port = { smsEnabled: true, sendWinBack } as unknown as NotificationDispatcher;

      const result = await dispatchAutoWinBacksForVenue(
        makeAutoPrisma(venue, [guest]).client,
        "v1",
        [makeLapsing("g1")],
        port,
        makeLogger(),
        { winBackDeps: { ...deps(), now: () => new Date(at) } }
      );

      expect(sendWinBack).not.toHaveBeenCalled();
      expect(result).toMatchObject({ enabled: true, sent: 0, resumeAt: new Date(next) });
    });

    it.each([
      ["9 AM", "2026-12-20T17:00:00Z"],
      ["7:59 PM", "2026-12-21T03:59:00Z"],
    ])("sends at %s", async (_label, at) => {
      const sendWinBack = vi.fn().mockResolvedValue(undefined);
      const port = { smsEnabled: true, sendWinBack } as unknown as NotificationDispatcher;

      const result = await dispatchAutoWinBacksForVenue(
        makeAutoPrisma(venue, [guest]).client,
        "v1",
        [makeLapsing("g1")],
        port,
        makeLogger(),
        { winBackDeps: { ...deps(), now: () => new Date(at) } }
      );

      expect(sendWinBack).toHaveBeenCalledOnce();
      expect(result.resumeAt).toBeUndefined();
    });

    describe("a scan that runs at night", () => {
      const HOUR_MS = 60 * 60 * 1000;
      const daysAgo = (n: number) => new Date(Date.now() - n * 24 * HOUR_MS);

      beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T11:00:00Z"));
      });
      afterEach(() => vi.useRealTimers());

      function nightMonitor() {
        const scanned = {
          ...guest,
          reservations: [35, 28, 21].map((n) => ({ startTime: daysAgo(n) })),
        };
        const { client } = makeAutoPrisma(venue, [scanned]);
        const sendWinBack = vi.fn().mockResolvedValue(undefined);
        const monitor = createLapsedGuestMonitor({
          prisma: client,
          emitLapsingGuests: vi.fn(),
          notificationPort: { smsEnabled: true, sendWinBack } as unknown as NotificationDispatcher,
          winBackDeps: deps(),
          startupDelayMs: 0,
        });
        monitor.start(makeLogger());
        return { monitor, sendWinBack };
      }

      it("sends when the day begins, once", async () => {
        const { monitor, sendWinBack } = nightMonitor();
        await vi.advanceTimersByTimeAsync(6 * HOUR_MS - 1000);
        expect(sendWinBack).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2000);
        expect(sendWinBack).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(2 * HOUR_MS);
        expect(sendWinBack).toHaveBeenCalledOnce();
        monitor.stop();
      });

      it("sends nothing after stop()", async () => {
        const { monitor, sendWinBack } = nightMonitor();
        await vi.advanceTimersByTimeAsync(HOUR_MS);
        monitor.stop();
        await vi.advanceTimersByTimeAsync(12 * HOUR_MS);
        expect(sendWinBack).not.toHaveBeenCalled();
      });
    });
  });
});
