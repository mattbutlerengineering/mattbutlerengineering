import { describe, expect, it, vi } from "vitest";

type Order = Record<string, "asc" | "desc" | { sort: "asc" | "desc"; nulls?: "first" | "last" }>;
type Row = Record<string, Date | string | null>;

const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

/** Orders rows the way Postgres would for the given `orderBy`. */
function inOrder(rows: Row[], orderBy: Order[]): Row[] {
  return [...rows].sort((a, b) => {
    for (const order of orderBy) {
      const [key, rule] = Object.entries(order)[0]!;
      const { sort, nulls } =
        typeof rule === "string" ? { sort: rule, nulls: undefined } : { nulls: undefined, ...rule };
      const [x, y] = [a[key], b[key]];
      if (x === y) continue;
      const nullsLast = (nulls ?? (sort === "desc" ? "first" : "last")) === "last";
      if (x == null) return nullsLast ? 1 : -1;
      if (y == null) return nullsLast ? -1 : 1;
      return (sort === "desc" ? -1 : 1) * (Number(x) - Number(y));
    }
    return 0;
  });
}

vi.mock("./database.js", () => ({
  prisma: {
    reservationTimeUpgradeAuthorization: {
      findFirst: ({ orderBy }: { orderBy: Order[] }) =>
        Promise.resolve(inOrder(db.rows as Row[], orderBy)[0] ?? null),
    },
  },
}));

const { venueTimeUpgradeService } = await import("./venue-time-upgrade.js");

const request = (over: Row): Row => ({
  status: "ACTIVE",
  originalStartTime: new Date("2026-07-10T23:30:00Z"),
  originalEndTime: new Date("2026-07-11T01:00:00Z"),
  targetStartTime: new Date("2026-07-10T22:30:00Z"),
  targetEndTime: new Date("2026-07-11T00:00:00Z"),
  targetLocalTime: "18:30",
  ianaTimezone: "America/New_York",
  authorizedAt: new Date("2026-07-01T12:00:00Z"),
  consumedAt: null,
  withdrawnAt: null,
  expiredAt: null,
  ...over,
});

describe("getManagedSummary", () => {
  const summary = () =>
    venueTimeUpgradeService.getManagedSummary({ venueId: "v1", reservationId: "r1" });
  const used = request({ status: "CONSUMED", consumedAt: new Date("2026-07-02T12:00:00Z") });

  it("shows the newest request, not one already used (#14933)", async () => {
    db.rows = [used, request({ authorizedAt: new Date("2026-07-03T12:00:00Z") })];

    expect(await summary()).toMatchObject({
      status: "active",
      changedAt: "2026-07-03T12:00:00.000Z",
    });
  });

  it("shows a used request while it is the newest", async () => {
    const earlier = request({
      status: "WITHDRAWN",
      authorizedAt: new Date("2026-06-30T12:00:00Z"),
      withdrawnAt: new Date("2026-06-30T13:00:00Z"),
    });
    db.rows = [earlier, used];

    expect(await summary()).toMatchObject({ status: "moved" });
  });
});
