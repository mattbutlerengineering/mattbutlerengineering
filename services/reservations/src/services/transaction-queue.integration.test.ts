/**
 * A page load sends more requests at once than the pool has connections, and every query here is a
 * transaction. The ones that queue must get their turn, not a 500 (#15437).
 *
 * Needs a real Postgres: skips loudly when `DATABASE_URL` is unset.
 */
import { afterAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => vi.stubEnv("PRISMA_CONNECTION_LIMIT", "3"));

import { db, prisma } from "./database.js";

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)("a burst of transactions on a full pool", () => {
  afterAll(() => db.shutdown());

  it("serves every transaction that waits its turn for about three seconds", async () => {
    // 30 transactions of 0.3 s on 3 connections: the last one starts after 2.7 s.
    const burst = Array.from({ length: 30 }, () =>
      prisma.$transaction((tx) => tx.$executeRaw`SELECT pg_sleep(0.3)`)
    );

    const failed = (await Promise.allSettled(burst)).filter((one) => one.status === "rejected");
    expect(failed.map((one) => String(one.reason))).toEqual([]);
  });
});
