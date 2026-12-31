import { experiencesSchema, type GoldenHourReport, type Opening } from "@mbe/types";
import { addDays } from "@mbe/availability";
import { prisma } from "./database.js";
import { consolidate } from "./golden-hour.js";

// Use recorded transitions, never scheduled end times, as evidence of service.
export async function goldenHourReport(
  venueId: string,
  date: string,
  options: Opening[],
  live: boolean
): Promise<GoldenHourReport> {
  const rows = await prisma.reservation.findMany({
    where: {
      venueId,
      date: { gte: new Date(live ? date : addDays(date, -29)), lte: new Date(date) },
      status: { in: ["CONFIRMED", "COMPLETED", "NO_SHOW", "CANCELLED"] },
    },
    select: {
      id: true,
      date: true,
      tableId: true,
      table: { select: { name: true } },
      experience: true,
      status: true,
      startTime: true,
      endTime: true,
      partySize: true,
      events: {
        where: { kind: "status_changed" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { createdAt: true },
      },
    },
    orderBy: { startTime: "desc" },
  });
  const seats = await prisma.tableEvent.findMany({
    where: { venueId, toStatus: "OCCUPIED", reservationId: { in: rows.map((r) => r.id) } },
    select: { reservationId: true, tableId: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  const arrivals = new Map(seats.map((e) => [e.reservationId, e.createdAt]));
  // Only history reads clears, and none before the earliest sitting can end one of these.
  const clears =
    live || !seats.length
      ? []
      : await prisma.tableEvent.findMany({
          where: {
            venueId,
            toStatus: "DIRTY",
            tableId: { in: seats.map((e) => e.tableId) },
            createdAt: { gte: seats.at(-1)!.createdAt },
          },
          select: { tableId: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        });
  // A booking completes some minutes after its table is cleared (#15405), so the party left at the
  // first clear after its last sitting at each table. Unless every table it sat at was cleared,
  // completion is the evidence.
  const departedAt = (id: string, completedAt: Date) => {
    const sittings = new Map<string, Date>();
    for (const seat of seats) {
      if (seat.reservationId === id && !sittings.has(seat.tableId))
        sittings.set(seat.tableId, seat.createdAt);
    }
    const left = [...sittings].flatMap(([tableId, satAt]) => {
      // Newest first, so the last match is the first clear after the sitting.
      const clear = clears
        .filter((c) => c.tableId === tableId && c.createdAt > satAt && c.createdAt <= completedAt)
        .at(-1);
      return clear ? [+clear.createdAt] : [];
    });
    return left.length && left.length === sittings.size ? new Date(Math.max(...left)) : completedAt;
  };
  const next = new Map<string, (typeof rows)[number]>();
  const history = new Map<string, GoldenHourReport["history"][number]>();
  const commitments: GoldenHourReport["commitments"] = [];
  for (const row of rows) {
    const following = next.get(row.tableId);
    if (row.status === "COMPLETED" || row.status === "CONFIRMED") next.set(row.tableId, row);
    if (!row.experience) continue;
    const e = experiencesSchema.safeParse([row.experience]).data?.[0];
    if (!e) continue;
    if (row.status === "CONFIRMED" && +row.date === Date.parse(date)) {
      commitments.push({
        id: row.id,
        table: row.table.name,
        name: e.name,
        end: row.endTime.toISOString(),
        seated: arrivals.has(row.id),
      });
    }
    if (live) continue;
    const total = history.get(e.id) ?? {
      name: e.name,
      bookings: 0,
      covers: 0,
      revenue: 0,
      completed: 0,
      onTime: 0,
      delayed: 0,
      following: 0,
    };
    history.set(e.id, total);
    total.bookings++;
    if (row.status !== "COMPLETED") continue;
    total.completed++;
    total.covers += row.partySize;
    total.revenue += row.partySize * e.spend;
    const completedAt = row.events[0]?.createdAt;
    const departure = completedAt && departedAt(row.id, completedAt);
    if (departure && departure <= row.endTime) total.onTime++;
    const arrival = following && arrivals.get(following.id);
    if (following && +following.date === +row.date && arrival) {
      total.following++;
      if (arrival > following.startTime) total.delayed++;
    }
  }
  return {
    openings: consolidate(options),
    commitments: commitments.reverse(),
    history: [...history.values()],
  };
}
