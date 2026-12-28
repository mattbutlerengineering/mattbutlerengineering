import { describe, expect, it, vi } from "vitest";
import type { DateException } from "@mbe/types";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({ prisma: { venue: { findUnique: vi.fn() } } });
});
vi.mock("./availability-config-v2.js", () => ({ loadConfigStateV2: vi.fn() }));

import { loadConfigStateV2 } from "./availability-config-v2.js";
import { currentServiceDay } from "./current-service-day.js";

describe("the service day a closure is judged from (#14355)", () => {
  it("is still the night before when that night has just been closed", async () => {
    const closed: DateException = {
      id: "just-closed",
      kind: "closed",
      source: "manual",
      startsOn: "2026-12-04",
      endsOn: "2026-12-04",
    };
    vi.mocked(loadConfigStateV2).mockResolvedValue({
      timezone: "UTC",
      sectionMembership: new Map(),
      effective: {
        venueServices: [{ id: "bar", name: "Bar", position: 0 }],
        weeklySchedules: [{ id: "ws", name: "Regular", isDefault: true }],
        weeklyScheduleServices: [
          {
            id: "fri",
            weeklyScheduleId: "ws",
            venueServiceId: "bar",
            weekday: 5,
            opensAt: 1020,
            lastSeatingAt: 1500,
            closesAt: 1560,
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online", "phone"],
          },
        ],
        dateExceptions: [closed],
        availabilityBlocks: [],
        availabilityBlockTables: [],
      },
    } as never);
    const now = new Date("2026-12-05T00:10:00Z");
    expect(await currentServiceDay("v1", now, "just-closed")).toBe("2026-12-04");
    expect(await currentServiceDay("v1", now)).toBe("2026-12-05");
  });
});
