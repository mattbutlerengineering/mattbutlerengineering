import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateMany: vi.fn(),
}));

vi.mock("./database.js", () => ({
  prisma: {},
}));

vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: vi.fn(async (_client, _venueId, work) =>
    work({ reservationTimeUpgradeNotification: { updateMany: mocks.updateMany } })
  ),
}));

import { createPrismaTimeUpgradeNoticeDeps } from "./time-upgrade-notifications.js";

describe("createPrismaTimeUpgradeNoticeDeps claim", () => {
  beforeEach(() => {
    mocks.updateMany.mockReset();
  });

  /** Claims a `PROCESSING` notice last touched `ageMs` ago, judged by the query's own filter. */
  async function claimAfter(ageMs: number) {
    const updatedAt = new Date(Date.now() - ageMs);
    mocks.updateMany.mockImplementation(async ({ where, data }) => {
      expect(data).toEqual({ status: "PROCESSING" });
      const matches = (where.OR ?? [where]).some(
        (or: { status: string | { in: string[] }; updatedAt?: { lt: Date } }) =>
          (typeof or.status === "string" ? [or.status] : or.status.in).includes("PROCESSING") &&
          (!or.updatedAt || updatedAt < or.updatedAt.lt)
      );
      return { count: matches ? 1 : 0 };
    });

    const deps = createPrismaTimeUpgradeNoticeDeps({
      sendEmail: vi.fn(),
      sendSms: vi.fn(),
      emailEnabled: true,
      smsEnabled: true,
      generateManageToken: vi.fn(),
      manageBaseUrl: vi.fn(),
      logger: { warn: vi.fn() },
    });

    return deps.claim("notice-1", "venue-1");
  }

  it("does not claim a notice another worker is already processing", async () => {
    await expect(claimAfter(5_000)).resolves.toBe(false);
  });

  it("claims one whose worker died mid-send, when the queue runs the job again (#14609)", async () => {
    await expect(claimAfter(60_000)).resolves.toBe(true);
  });
});
