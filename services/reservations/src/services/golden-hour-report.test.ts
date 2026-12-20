import { it, expect, vi } from "vitest";
import { goldenHourReport } from "./golden-hour-report.js";
const mocks = vi.hoisted(() => ({ reservations: vi.fn(), seats: vi.fn() }));
vi.mock("./database.js", () => ({
  prisma: { reservation: { findMany: mocks.reservations }, tableEvent: { findMany: mocks.seats } },
}));
it("credits only completed covers and compares the next seating with its own start", async () => {
  const date = new Date("2026-12-19");
  const endTime = new Date("2026-12-19T19:15Z");
  const experience = {
    id: "show",
    name: "Show",
    durationMinutes: 75,
    minPartySize: 1,
    maxPartySize: 4,
    from: "18:00",
    until: "19:15",
    spend: 45,
  };
  const base = { tableId: "window", date, experience, endTime, partySize: 2 };
  mocks.reservations.mockResolvedValue([
    {
      ...base,
      id: "next",
      startTime: new Date("2026-12-19T19:30Z"),
      experience: null,
      status: "CONFIRMED",
    },
    { ...base, id: "show", status: "COMPLETED", events: [{ createdAt: endTime }] },
    { ...base, id: "cancelled", status: "CANCELLED" },
  ]);
  mocks.seats.mockResolvedValue([
    { reservationId: "next", createdAt: new Date("2026-12-19T19:35Z") },
  ]);
  const report = await goldenHourReport("venue", "2026-12-19", [], false);
  expect(report.history).toEqual([
    {
      name: "Show",
      bookings: 2,
      completed: 1,
      covers: 2,
      revenue: 90,
      onTime: 1,
      following: 1,
      delayed: 1,
    },
  ]);
});
