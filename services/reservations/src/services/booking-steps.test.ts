import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: { bookingStepCount: { upsert: vi.fn(), findMany: vi.fn() } },
  });
});
vi.mock("./current-service-day.js", () => ({ currentServiceDay: vi.fn(async () => "2027-01-02") }));

import { prisma } from "./database.js";
import { bookingStepsService } from "./booking-steps.js";

const DAY = new Date("2027-01-02T00:00:00.000Z");

beforeEach(() => vi.clearAllMocks());

describe("booking step counts (ADR-103)", () => {
  it("adds one to the step on the venue's service day, and stores nothing else", async () => {
    await bookingStepsService.countStep("v1", "time-slot");
    expect(prisma.bookingStepCount.upsert).toHaveBeenCalledWith({
      where: { venueId_date_step: { venueId: "v1", date: DAY, step: "time-slot" } },
      create: { venueId: "v1", date: DAY, step: "time-slot", count: 1 },
      update: { count: { increment: 1 } },
    });
  });

  it("reads every step of a day, with zero for one nobody reached", async () => {
    vi.mocked(prisma.bookingStepCount.findMany).mockResolvedValue([
      { step: "date-party", count: 9 },
      { step: "confirmation", count: 2 },
      { step: "a-step-since-removed", count: 4 },
    ] as never);
    await expect(bookingStepsService.stepsOn("v1", "2027-01-02")).resolves.toEqual({
      "date-party": 9,
      "time-slot": 0,
      "guest-details": 0,
      payment: 0,
      confirmation: 2,
    });
    expect(prisma.bookingStepCount.findMany).toHaveBeenCalledWith({
      where: { venueId: "v1", date: DAY },
      select: { step: true, count: true },
    });
  });
});
