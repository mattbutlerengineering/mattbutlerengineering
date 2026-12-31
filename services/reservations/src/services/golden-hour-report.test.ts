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

// Completion is written once the undo window has passed, so it is later than the departure.
it("counts a party on time when its table was cleared before the end, then completed after", async () => {
  const at = (time: string) => new Date(`2026-12-19T${time}Z`);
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
  const base = {
    tableId: "window",
    date: new Date("2026-12-19"),
    experience,
    startTime: at("18:00"),
    endTime: at("19:30"),
    partySize: 2,
    status: "COMPLETED",
  };
  mocks.reservations.mockResolvedValue([
    // cleared before the end
    { ...base, id: "early", events: [{ createdAt: at("19:32") }] },
    // cleared by mistake, seated again, really cleared after the end
    { ...base, id: "late", tableId: "bar", events: [{ createdAt: at("19:50") }] },
    // joined tables, only one cleared, so completion is the evidence
    { ...base, id: "half", tableId: "booth", events: [{ createdAt: at("19:45") }] },
    // joined tables, the second cleared after the end
    { ...base, id: "joined", tableId: "patio", events: [{ createdAt: at("19:45") }] },
  ]);
  const events = [
    { reservationId: "early", tableId: "window", toStatus: "OCCUPIED", createdAt: at("18:00") },
    { reservationId: null, tableId: "window", toStatus: "DIRTY", createdAt: at("19:27") },
    { reservationId: "late", tableId: "bar", toStatus: "OCCUPIED", createdAt: at("18:00") },
    { reservationId: null, tableId: "bar", toStatus: "DIRTY", createdAt: at("19:00") },
    { reservationId: "late", tableId: "bar", toStatus: "OCCUPIED", createdAt: at("19:01") },
    { reservationId: null, tableId: "bar", toStatus: "DIRTY", createdAt: at("19:45") },
    { reservationId: "half", tableId: "booth", toStatus: "OCCUPIED", createdAt: at("18:00") },
    { reservationId: "half", tableId: "booth2", toStatus: "OCCUPIED", createdAt: at("18:00") },
    { reservationId: null, tableId: "booth", toStatus: "DIRTY", createdAt: at("19:20") },
    { reservationId: "joined", tableId: "patio", toStatus: "OCCUPIED", createdAt: at("18:00") },
    { reservationId: "joined", tableId: "patio2", toStatus: "OCCUPIED", createdAt: at("18:00") },
    { reservationId: null, tableId: "patio", toStatus: "DIRTY", createdAt: at("19:20") },
    { reservationId: null, tableId: "patio2", toStatus: "DIRTY", createdAt: at("19:40") },
  ];
  mocks.seats.mockImplementation(async ({ where }) =>
    events.filter((e) => e.toStatus === where.toStatus).sort((a, b) => +b.createdAt - +a.createdAt)
  );
  const report = await goldenHourReport("venue", "2026-12-19", [], false);
  expect(report.history[0]).toMatchObject({ completed: 4, onTime: 1 });
});
