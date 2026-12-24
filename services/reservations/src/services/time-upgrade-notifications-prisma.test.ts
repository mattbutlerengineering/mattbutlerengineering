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

  it("does not claim a notice another worker is already processing", async () => {
    mocks.updateMany.mockImplementation(async ({ where, data }) => {
      const currentStatus = "PROCESSING";
      if (!where.status.in.includes(currentStatus)) return { count: 0 };
      expect(data).toEqual({ status: "PROCESSING" });
      return { count: 1 };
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

    await expect(deps.claim("notice-1", "venue-1")).resolves.toBe(false);
  });
});
