import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import type { FloorPlanProposalRow } from "@mbe/types";
import { PrismaClient } from "../generated/prisma/index.js";
import { bookSlot } from "./book-slot.js";
import { floorPlanProposalService } from "./floor-plan-proposal.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Real-Postgres proof for floor plan proposals: that a dry run writes nothing,
 * that an apply writes every row or none, and that bookings and stale tables are
 * rechecked inside the writing transaction. A mocked Prisma shows none of that.
 *
 * Skips when `DATABASE_URL` is unset; CI's `build` job (RLS integration step) runs it.
 * Shares the FORCE-toggling suites' advisory lock so it never sees their window.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("floor plan proposal (real Postgres)", () => {
  const venueId = `fp-proposal-it-${randomUUID()}`;
  let lockClient: pg.Client;
  let pool: pg.Pool;
  let client: PrismaClient;

  function inVenue<T>(work: (tx: PrismaClient) => Promise<T>): Promise<T> {
    return client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
      return work(tx as unknown as PrismaClient);
    });
  }

  const propose = (planId: string, rows: FloorPlanProposalRow[], dryRun = false) =>
    runWithVenueContext(venueId, () => floorPlanProposalService.propose(planId, rows, { dryRun }));

  /** A plan with one 4-seat table per name; names get a suffix to stay venue-unique. */
  async function plan(...names: string[]) {
    const suffix = randomUUID().slice(0, 6);
    return inVenue(async (tx) => {
      const floorPlan = await tx.floorPlan.create({
        data: { venueId, name: `Plan ${suffix}`, layoutJson: { width: 800, height: 600 } },
      });
      const tables = [];
      for (const [i, name] of names.entries()) {
        tables.push(
          await tx.table.create({
            data: {
              venueId,
              floorPlanId: floorPlan.id,
              name: `${name}-${suffix}`,
              capacity: 4,
              minCovers: 3,
              maxCovers: 6,
              shapeMetadata: { x: 40 + i * 100, y: 40, width: 80, height: 60, shape: "rectangle" },
            },
          })
        );
      }
      return { id: floorPlan.id, suffix, tables };
    });
  }

  const book = (tableId: string, over: Record<string, unknown> = {}) =>
    inVenue((tx) =>
      tx.reservation.create({
        data: {
          venueId,
          tableId,
          date: new Date("2099-01-01T00:00:00Z"),
          startTime: new Date("2099-01-01T19:00:00Z"),
          endTime: new Date("2099-01-01T20:30:00Z"),
          partySize: 4,
          status: "CONFIRMED",
          guestName: "Ana Ruiz",
          ...over,
        },
      })
    );

  const snapshot = (planId: string) =>
    inVenue((tx) =>
      tx.table.findMany({ where: { floorPlanId: planId }, orderBy: { name: "asc" } })
    );

  const base = (table: { id: string; updatedAt: Date }) => ({
    tableId: table.id,
    baseUpdatedAt: table.updatedAt.toISOString(),
  });

  const add = (name: string): FloorPlanProposalRow => ({
    op: "add",
    name,
    seats: 2,
    shape: "square",
    x: 400,
    y: 400,
    width: 60,
    height: 60,
  });

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);

    pool = new pg.Pool({ connectionString: DATABASE_URL! });
    client = new PrismaClient({ adapter: new PrismaPg(pool) });
    await inVenue((tx) =>
      tx.venue.create({
        data: { id: venueId, name: "Proposal IT", slug: venueId, ianaTimezone: "UTC" },
      })
    );
  });

  afterAll(async () => {
    await inVenue(async (tx) => {
      await tx.reservation.deleteMany({ where: { venueId } });
      await tx.reservationHold.deleteMany({ where: { venueId } });
      await tx.table.deleteMany({ where: { venueId } });
      await tx.floorPlan.deleteMany({ where: { venueId } });
      await tx.venue.deleteMany({ where: { id: venueId } });
    });
    await client.$disconnect();
    await pool.end();
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  describe("dry run", () => {
    it("reports a seated, in-progress booking as blocking and writes nothing", async () => {
      const { id, suffix, tables } = await plan("A1", "A2");
      const [booked, free] = tables as [(typeof tables)[0], (typeof tables)[0]];
      await book(booked.id, {
        startTime: new Date(Date.now() - 3_600_000),
        endTime: new Date(Date.now() + 3_600_000),
      });
      const before = await snapshot(id);

      const outcome = await propose(
        id,
        [{ op: "remove", ...base(booked) }, { op: "remove", ...base(free) }, add(`N-${suffix}`)],
        true
      );

      expect(outcome).toMatchObject({
        kind: "ok",
        applied: [],
        blocked: [{ tableId: booked.id, reason: "has_upcoming" }],
      });
      expect(await snapshot(id)).toEqual(before);
    });

    it("refuses a name another table in the venue already holds", async () => {
      const other = await plan("B1");
      const { id } = await plan("B2");

      const outcome = await propose(id, [add(other.tables[0]!.name)], true);

      expect(outcome).toMatchObject({ kind: "invalid" });
    });

    it("refuses a tableId that is not on the plan", async () => {
      const other = await plan("C1");
      const { id } = await plan("C2");

      const outcome = await propose(id, [{ op: "remove", ...base(other.tables[0]!) }], true);

      expect(outcome).toMatchObject({ kind: "invalid" });
    });

    it("refuses a sectionId that belongs to another plan", async () => {
      const other = await plan("S1");
      const { id, suffix } = await plan("S2");
      const section = await inVenue((tx) =>
        tx.floorPlanSection.create({ data: { venueId, floorPlanId: other.id, name: "Patio" } })
      );

      const outcome = await propose(
        id,
        [{ ...add(`SN-${suffix}`), sectionId: section.id } as FloorPlanProposalRow],
        true
      );

      expect(outcome).toMatchObject({ kind: "invalid" });
    });

    it("answers not_found for a plan that does not exist", async () => {
      expect(await propose("nope", [add("X")], true)).toEqual({ kind: "not_found" });
    });
  });

  describe("apply", () => {
    it("writes adds, seat changes and removes, keeping covers within the new seats", async () => {
      const { id, suffix, tables } = await plan("D1", "D2");
      const [changed, removed] = tables as [(typeof tables)[0], (typeof tables)[0]];

      const outcome = await propose(id, [
        { op: "update", ...base(changed), seats: 2 },
        { op: "remove", ...base(removed) },
        add(`DN-${suffix}`),
      ]);

      expect(outcome.kind).toBe("ok");
      const after = await snapshot(id);
      expect(after.map((t) => [t.name, t.capacity, t.minCovers, t.maxCovers])).toEqual([
        [`D1-${suffix}`, 2, 2, 2],
        [`DN-${suffix}`, 2, 1, null],
      ]);
      // Never booked or held: gone for good.
      expect(await inVenue((tx) => tx.table.count({ where: { id: removed.id } }))).toBe(0);
    });

    it("refuses a booking written after the table was shrunk below its party (#11476)", async () => {
      const { id, tables } = await plan("S1");
      const table = tables[0]!;
      await propose(id, [{ op: "update", ...base(table), seats: 2 }]);

      const written = await runWithVenueContext(venueId, () =>
        bookSlot({
          tableId: table.id,
          venueId,
          date: new Date("2099-02-01T00:00:00Z"),
          window: {
            startTime: new Date("2099-02-01T19:00:00Z"),
            endTime: new Date("2099-02-01T20:30:00Z"),
          },
          partySize: 4,
          write: async () => "written",
        })
      );

      expect(written.ok).toBe(false);
    });

    it("detaches and deactivates a removed table that has history, freeing its name", async () => {
      const { id, tables } = await plan("E1");
      const table = tables[0]!;
      await book(table.id, { status: "CANCELLED" });

      const outcome = await propose(id, [{ op: "remove", ...base(table) }]);

      expect(outcome.kind).toBe("ok");
      const kept = await inVenue((tx) => tx.table.findUnique({ where: { id: table.id } }));
      expect(kept).toMatchObject({
        name: `${table.name} (archived)`,
        isActive: false,
        floorPlanId: null,
        shapeMetadata: null,
      });
    });

    const hold = (tableId: string, expiresAt: Date) =>
      inVenue((tx) =>
        tx.reservationHold.create({
          data: {
            venueId,
            tableId,
            date: new Date("2099-01-01T00:00:00Z"),
            startTime: new Date("2099-01-01T19:00:00Z"),
            endTime: new Date("2099-01-01T20:30:00Z"),
            partySize: 4,
            sessionId: randomUUID(),
            expiresAt,
          },
        })
      );

    it("writes nothing while a guest holds a table it would remove", async () => {
      const { id, tables } = await plan("H1");
      await hold(tables[0]!.id, new Date("2099-01-01T00:00:00Z"));

      const outcome = await propose(id, [{ op: "remove", ...base(tables[0]!) }]);

      expect(outcome).toMatchObject({ kind: "blocked", blocked: [{ reason: "being_booked" }] });
      expect(await snapshot(id)).toHaveLength(1);
    });

    it("ignores a hold that has expired", async () => {
      const { id, tables } = await plan("H2");
      await hold(tables[0]!.id, new Date("2000-01-01T00:00:00Z"));

      expect((await propose(id, [{ op: "remove", ...base(tables[0]!) }])).kind).toBe("ok");
    });

    it("raises the most covers a table takes when its seats are raised", async () => {
      const { id, tables } = await plan("H3");

      await propose(id, [{ op: "update", ...base(tables[0]!), seats: 8 }]);

      expect((await snapshot(id))[0]).toMatchObject({ capacity: 8, maxCovers: 8 });
    });

    it("writes nothing when a booking arrived after the dry run", async () => {
      const { id, suffix, tables } = await plan("F1");
      const rows: FloorPlanProposalRow[] = [
        add(`FN-${suffix}`),
        { op: "remove", ...base(tables[0]!) },
      ];
      expect(await propose(id, rows, true)).toMatchObject({ kind: "ok", blocked: [] });
      await book(tables[0]!.id);
      const before = await snapshot(id);

      const outcome = await propose(id, rows);

      expect(outcome).toMatchObject({ kind: "blocked", blocked: [{ tableId: tables[0]!.id }] });
      expect(await snapshot(id)).toEqual(before);
    });

    it("writes nothing when a table changed since the proposal", async () => {
      const { id, suffix, tables } = await plan("G1", "G2");
      const stale = tables[0]!;
      await inVenue((tx) => tx.table.update({ where: { id: stale.id }, data: { capacity: 5 } }));
      const before = await snapshot(id);

      const outcome = await propose(id, [add(`GN-${suffix}`), { op: "remove", ...base(stale) }]);

      expect(outcome).toEqual({ kind: "stale", tableIds: [stale.id] });
      expect(await snapshot(id)).toEqual(before);
    });

    it("switches off the joined sets of a removed table, and no others (#14426)", async () => {
      const { id, suffix, tables } = await plan("J1", "J2", "J3", "J4");
      const [j1, j2, j3, j4] = tables.map((t) => t.id) as [string, string, string, string];
      const join = (name: string, tableIds: string[]) =>
        inVenue((tx) =>
          tx.tableCombination.create({
            data: {
              venueId,
              name: `${name}-${suffix}`,
              minSeats: 8,
              maxSeats: 10,
              members: { create: tableIds.map((tableId) => ({ venueId, tableId })) },
            },
          })
        );
      const never = await join("never booked", [j1, j2, j3]);
      const past = await join("booked before", [j1, j2, j4]);
      const kept = await join("kept", [j1, j2]);
      await book(j4, {
        date: new Date("2020-01-01T00:00:00Z"),
        startTime: new Date("2020-01-01T19:00:00Z"),
        endTime: new Date("2020-01-01T20:30:00Z"),
        status: "COMPLETED",
      });

      const outcome = await propose(id, [
        { op: "remove", ...base(tables[2]!) },
        { op: "remove", ...base(tables[3]!) },
      ]);

      expect(outcome.kind).toBe("ok");
      const sets = await inVenue((tx) =>
        tx.tableCombination.findMany({ where: { name: { endsWith: suffix } } })
      );
      const isActive = new Map(sets.map((s) => [s.id, s.isActive]));
      expect(isActive.get(never.id)).toBe(false);
      expect(isActive.get(past.id)).toBe(false);
      expect(isActive.get(kept.id)).toBe(true);
    });

    it("rolls back every row when one fails part way", async () => {
      const { id, tables } = await plan("H1", "H2");
      const before = await snapshot(id);

      // Postgres refuses a NUL byte, so the last write fails after the first two ran.
      await expect(
        propose(id, [
          { op: "update", ...base(tables[0]!), seats: 2 },
          { op: "remove", ...base(tables[1]!) },
          add("bad\u0000name"),
        ])
      ).rejects.toThrow();

      expect(await snapshot(id)).toEqual(before);
    });

    it("refuses a repeat of the same adds without duplicating them", async () => {
      const { id, suffix } = await plan("I1");
      const rows = [add(`IN-${suffix}`)];
      expect((await propose(id, rows)).kind).toBe("ok");

      const again = await propose(id, rows);

      expect(again).toMatchObject({ kind: "invalid" });
      expect(await snapshot(id)).toHaveLength(2);
    });
  });
});
