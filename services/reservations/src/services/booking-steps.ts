import { BOOKING_STEPS, type BookingStepCounts, type BookingStepName } from "@mbe/types";
import { currentServiceDay } from "./current-service-day.js";
import { prisma } from "./database.js";

/** Booking step counts (ADR-103). A count per venue, service day and step; never anything about a guest. */
export const bookingStepsService = {
  async countStep(venueId: string, step: BookingStepName): Promise<void> {
    const day = await currentServiceDay(venueId, new Date());
    const date = new Date(`${day}T00:00:00.000Z`);
    await prisma.bookingStepCount.upsert({
      where: { venueId_date_step: { venueId, date, step } },
      create: { venueId, date, step, count: 1 },
      update: { count: { increment: 1 } },
    });
  },

  async stepsOn(venueId: string, day: string): Promise<BookingStepCounts> {
    const rows = await prisma.bookingStepCount.findMany({
      where: { venueId, date: new Date(`${day}T00:00:00.000Z`) },
      select: { step: true, count: true },
    });
    const counts = new Map(rows.map((row) => [row.step, row.count]));
    return Object.fromEntries(
      BOOKING_STEPS.map((step) => [step, counts.get(step) ?? 0])
    ) as BookingStepCounts;
  },
};
