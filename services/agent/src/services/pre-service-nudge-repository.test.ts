import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";

const { tx, fakePrisma, order } = vi.hoisted(() => {
  const order: string[] = [];
  const tx = {
    $executeRaw: vi.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      order.push(`set_config:${String(values[0])}`);
      return 1;
    }),
    preServiceNudgeDismissal: {
      findMany: vi.fn(async () => {
        order.push("dismissal.findMany");
        return [] as unknown[];
      }),
      createMany: vi.fn(async () => {
        order.push("dismissal.createMany");
        return { count: 0 };
      }),
      upsert: vi.fn(async () => {
        order.push("dismissal.upsert");
        return {};
      }),
      deleteMany: vi.fn(async () => {
        order.push("dismissal.deleteMany");
        return { count: 0 };
      }),
    },
    preServiceNudgeSuppression: {
      findMany: vi.fn(async () => {
        order.push("suppression.findMany");
        return [] as unknown[];
      }),
      upsert: vi.fn(async () => {
        order.push("suppression.upsert");
        return {};
      }),
      deleteMany: vi.fn(async () => {
        order.push("suppression.deleteMany");
        return { count: 0 };
      }),
    },
  };
  const fakePrisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { tx, fakePrisma, order };
});
vi.mock("./database.js", () => ({ prisma: fakePrisma }));

import { prismaPreServiceNudgeRepository as repo } from "./pre-service-nudge-repository.js";

const dismissedRow = (serviceKey: string, dismissed = true) => ({
  serviceKey,
  dismissedAt: dismissed ? new Date() : null,
});

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
});

describe("prismaPreServiceNudgeRepository", () => {
  it("sets the venue for RLS before any query, in the same transaction", async () => {
    await repo.state("venue-1", "2026-12-19:v1");
    expect(order[0]).toBe("set_config:venue-1");
    expect(order.slice(1).every((step) => !step.startsWith("set_config"))).toBe(true);
    expect(fakePrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("sets the venue first for every write too", async () => {
    await repo.recordShown("venue-2", "2026-12-19:v1", ["overbooking"]);
    await repo.dismiss("venue-2", "overbooking", "2026-12-19:v1");
    await repo.reenable("venue-2", "overbooking");
    const firsts = fakePrisma.$transaction.mock.calls.length;
    expect(firsts).toBe(3);
    expect(order.filter((s) => s.startsWith("set_config"))).toEqual([
      "set_config:venue-2",
      "set_config:venue-2",
      "set_config:venue-2",
    ]);
    expect(order[0]).toBe("set_config:venue-2");
  });

  it("reads this service's dismissals and the suppressed signals", async () => {
    tx.preServiceNudgeDismissal.findMany.mockResolvedValueOnce([
      { signal: "vip_arrivals" },
    ] as never);
    tx.preServiceNudgeSuppression.findMany.mockResolvedValueOnce([
      { signal: "eighty_sixed_items" },
    ] as never);
    const state = await repo.state("v1", "2026-12-19:v1");
    expect([...state.dismissed]).toEqual(["vip_arrivals"]);
    expect([...state.suppressed]).toEqual(["eighty_sixed_items"]);
  });

  it("does not suppress after two dismissed services", async () => {
    tx.preServiceNudgeDismissal.findMany.mockResolvedValueOnce([
      dismissedRow("2026-12-19:v1"),
      dismissedRow("2026-12-18:v1"),
    ] as never);
    expect(await repo.dismiss("v1", "overbooking", "2026-12-19:v1")).toEqual({
      suppressed: false,
    });
    expect(tx.preServiceNudgeSuppression.upsert).not.toHaveBeenCalled();
  });

  it("suppresses the signal after three dismissed services in a row", async () => {
    tx.preServiceNudgeDismissal.findMany.mockResolvedValueOnce([
      dismissedRow("2026-12-19:v1"),
      dismissedRow("2026-12-18:v1"),
      dismissedRow("2026-12-17:v1"),
    ] as never);
    expect(await repo.dismiss("v1", "overbooking", "2026-12-19:v1")).toEqual({
      suppressed: true,
    });
    expect(tx.preServiceNudgeSuppression.upsert).toHaveBeenCalledTimes(1);
  });

  it("does not suppress when a shown nudge in between was not dismissed", async () => {
    tx.preServiceNudgeDismissal.findMany.mockResolvedValueOnce([
      dismissedRow("2026-12-19:v1"),
      dismissedRow("2026-12-18:v1", false),
      dismissedRow("2026-12-17:v1"),
    ] as never);
    expect((await repo.dismiss("v1", "overbooking", "2026-12-19:v1")).suppressed).toBe(false);
  });

  it("re-enabling clears the suppression and the signal's history", async () => {
    await repo.reenable("v1", "vip_arrivals");
    expect(tx.preServiceNudgeSuppression.deleteMany).toHaveBeenCalledWith({
      where: { venueId: "v1", signal: "vip_arrivals" },
    });
    expect(tx.preServiceNudgeDismissal.deleteMany).toHaveBeenCalledWith({
      where: { venueId: "v1", signal: "vip_arrivals" },
    });
  });
});

describe("pre-service nudge migration", () => {
  it("enables and forces RLS with a venue_isolation policy on both tables", () => {
    const sql = readFileSync(
      new URL(
        "../../prisma/migrations/20261219120000_add_pre_service_nudges/migration.sql",
        import.meta.url
      ),
      "utf8"
    );
    for (const table of ["pre_service_nudge_dismissals", "pre_service_nudge_suppressions"]) {
      expect(sql).toContain(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`CREATE POLICY venue_isolation ON "${table}"`);
    }
    expect(sql).not.toMatch(/DROP|ALTER TABLE "(?!pre_service)/);
  });
});
