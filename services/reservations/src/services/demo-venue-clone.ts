import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../generated/prisma/index.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { planVenueMigration } from "./availability-migration.js";
import { writeInitialV2Config } from "./availability-config-rows-v2.js";
import { DEMO_VENUE_ID, ensureDemoVenue } from "./demo-venue.js";
import { recordReservationEvent, toEventState } from "./reservation-events.js";
import { demoUserSub } from "./demo-session-token.js";

const DEMO_GUESTS = [
  { name: "Ada Chen", email: "ada.chen@example.invalid", phone: "+12065550101", visits: 8 },
  { name: "Luis Ortega", email: "luis.ortega@example.invalid", phone: "+12065550102", visits: 3 },
  { name: "Priya Shah", email: "priya.shah@example.invalid", phone: "+12065550103", visits: 12 },
  {
    name: "Noah Williams",
    email: "noah.williams@example.invalid",
    phone: "+12065550104",
    visits: 1,
  },
  { name: "Mina Park", email: "mina.park@example.invalid", phone: "+12065550105", visits: 5 },
] as const;

function atHour(day: Date, hour: number, minute = 0): Date {
  const next = new Date(day);
  next.setUTCHours(hour, minute, 0, 0);
  return next;
}

function dateOnly(day: Date): Date {
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
}

// reservation_events and table_events are append-only for the app role, so they
// are left to the cascade from reservations and tables.
async function wipeVenueContents(tx: Prisma.TransactionClient, venueId: string): Promise<void> {
  await tx.deposit.deleteMany({ where: { reservation: { venueId } } });
  // Closure outcomes, time waitlist entries and slot alerts: the app role cannot delete them.
  await tx.$executeRaw`SELECT app_wipe_demo_retained_rows(${venueId})`;
  await tx.reservation.deleteMany({ where: { venueId } });
  await tx.reservationHold.deleteMany({ where: { venueId } });
  await tx.waitlistEntry.deleteMany({ where: { venueId } });
  await tx.guest.deleteMany({ where: { venueId } });
  await tx.table.deleteMany({ where: { venueId } });
  await tx.floorPlanSection.deleteMany({ where: { venueId } });
  await tx.floorPlan.deleteMany({ where: { venueId } });
  await tx.menuItem.deleteMany({ where: { venueId } });
  await tx.menuSection.deleteMany({ where: { venueId } });
  await tx.menu.deleteMany({ where: { venueId } });
  await tx.availabilityBlockTable.deleteMany({ where: { venueId } });
  await tx.availabilityBlock.deleteMany({ where: { venueId } });
  await tx.dateException.deleteMany({ where: { venueId } });
  await tx.weeklyScheduleService.deleteMany({ where: { venueId } });
  await tx.weeklySchedule.deleteMany({ where: { venueId } });
  await tx.venueService.deleteMany({ where: { venueId } });
}

async function copyStructure(
  prisma: PrismaClient,
  fromVenueId: string,
  toVenueId: string
): Promise<void> {
  const source = await inVenueTransaction(prisma, fromVenueId, async (tx) => {
    const venue = await tx.venue.findUniqueOrThrow({ where: { id: fromVenueId } });
    const floors = await tx.floorPlan.findMany({ where: { venueId: fromVenueId } });
    const tables = await tx.table.findMany({ where: { venueId: fromVenueId } });
    const menus = await tx.menu.findMany({
      where: { venueId: fromVenueId },
      include: { sections: { include: { items: true } } },
    });
    return { venue, floors, tables, menus };
  });

  await inVenueTransaction(prisma, toVenueId, async (tx) => {
    await tx.venue.update({
      where: { id: toVenueId },
      data: {
        name: source.venue.name,
        ianaTimezone: source.venue.ianaTimezone,
        currencyCode: source.venue.currencyCode,
        operatingHours: source.venue.operatingHours as Prisma.InputJsonValue,
        settings: source.venue.settings as Prisma.InputJsonValue,
        depositEnabled: false,
      },
    });

    const plan = planVenueMigration(
      {
        operatingHours: source.venue.operatingHours,
        settings: source.venue.settings,
        ianaTimezone: source.venue.ianaTimezone,
      },
      new Date()
    );
    if (plan.kind === "migrate") {
      const rows = await tx.weeklySchedule.count({
        where: { venueId: toVenueId, isDefault: true, archivedAt: null },
      });
      if (rows === 0) await writeInitialV2Config(tx, toVenueId, plan.config);
    }

    const floorIds = new Map<string, string>();
    for (const floor of source.floors) {
      const created = await tx.floorPlan.create({
        data: {
          venueId: toVenueId,
          name: floor.name,
          isActive: floor.isActive,
          layoutJson: floor.layoutJson as Prisma.InputJsonValue,
        },
      });
      floorIds.set(floor.id, created.id);
    }

    for (const table of source.tables) {
      await tx.table.create({
        data: {
          venueId: toVenueId,
          floorPlanId: table.floorPlanId ? (floorIds.get(table.floorPlanId) ?? null) : null,
          name: table.name,
          tableNumber: table.tableNumber,
          capacity: table.capacity,
          minCovers: table.minCovers,
          maxCovers: table.maxCovers,
          location: table.location,
          shapeMetadata: table.shapeMetadata as Prisma.InputJsonValue,
          priority: table.priority,
        },
      });
    }

    for (const menu of source.menus) {
      await tx.menu.create({
        data: {
          venueId: toVenueId,
          name: menu.name,
          slug: menu.slug,
          description: menu.description,
          status: menu.status,
          sections: {
            create: menu.sections.map((section) => ({
              venueId: toVenueId,
              name: section.name,
              displayOrder: section.displayOrder,
              items: {
                create: section.items.map((item) => ({
                  venueId: toVenueId,
                  name: item.name,
                  description: item.description,
                  priceCents: item.priceCents,
                  displayOrder: item.displayOrder,
                })),
              },
            })),
          },
        },
      });
    }
  });
}

async function seedTonight(prisma: PrismaClient, venueId: string, now: Date): Promise<void> {
  await inVenueTransaction(prisma, venueId, async (tx) => {
    const tables = await tx.table.findMany({ where: { venueId }, orderBy: { name: "asc" } });
    if (tables.length === 0) return;

    const guests = [];
    for (const guest of DEMO_GUESTS) {
      guests.push(
        await tx.guest.create({
          data: {
            venueId,
            name: guest.name,
            email: guest.email,
            phone: guest.phone,
            visitCount: guest.visits,
            lastVisit: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000),
          },
        })
      );
    }

    const today = dateOnly(now);
    const bookings = [
      { guest: 0, table: 0, hour: 17, party: 2, status: "CONFIRMED" as const },
      { guest: 1, table: 2, hour: 18, party: 4, status: "CONFIRMED" as const },
      { guest: 2, table: 4, hour: 19, party: 6, status: "CONFIRMED" as const },
      { guest: 3, table: 1, hour: 20, party: 2, status: "PENDING" as const },
    ];
    for (const booking of bookings) {
      const table = tables[booking.table] ?? tables[0]!;
      const guest = guests[booking.guest]!;
      const start = atHour(now, booking.hour);
      const end = atHour(now, booking.hour + 1, 30);
      const reservation = await tx.reservation.create({
        data: {
          venueId,
          tableId: table.id,
          guestId: guest.id,
          guestName: guest.name,
          guestEmail: guest.email,
          guestPhone: guest.phone,
          date: today,
          startTime: start,
          endTime: end,
          partySize: booking.party,
          status: booking.status,
          source: "staff",
        },
      });
      await recordReservationEvent(tx, {
        venueId,
        reservationId: reservation.id,
        kind: "created",
        actor: { type: "staff", id: "demo-seed" },
        to: toEventState(reservation),
      });
    }

    await tx.waitlistEntry.create({
      data: {
        venueId,
        partySize: 3,
        guestName: "Walk-in Jordan",
        guestPhone: "+12065550106",
        guestEmail: "jordan.walkin@example.invalid",
        position: 1,
        estimatedWaitMinutes: 20,
        status: "waiting",
      },
    });
  });
}

export async function createDemoClone(
  prisma: PrismaClient,
  sessionId: string
): Promise<{ venueId: string; slug: string }> {
  await ensureDemoVenue(prisma);
  const venueId = `demo-session-${sessionId}`;
  const slug = `demo-${sessionId}`;
  const template = await inVenueTransaction(prisma, DEMO_VENUE_ID, (tx) =>
    tx.venue.findUniqueOrThrow({ where: { id: DEMO_VENUE_ID } })
  );

  await inVenueTransaction(prisma, venueId, async (tx) => {
    await tx.venue.create({
      data: {
        id: venueId,
        venueGroupId: template.venueGroupId,
        name: template.name,
        slug,
        ianaTimezone: template.ianaTimezone,
        currencyCode: template.currencyCode,
        operatingHours: template.operatingHours as Prisma.InputJsonValue,
        settings: template.settings as Prisma.InputJsonValue,
        isDemo: true,
        demoTemplate: false,
      },
    });
    await tx.venueMembership.create({
      data: {
        userSub: demoUserSub(sessionId),
        venueId,
        role: "manager",
        displayName: "Demo manager",
      },
    });
  });

  await copyStructure(prisma, DEMO_VENUE_ID, venueId);
  await seedTonight(prisma, venueId, new Date());
  return { venueId, slug };
}

export async function resetDemoClone(prisma: PrismaClient, venueId: string): Promise<void> {
  await inVenueTransaction(prisma, venueId, async (tx) => {
    await wipeVenueContents(tx, venueId);
  });
  await copyStructure(prisma, DEMO_VENUE_ID, venueId);
  await seedTonight(prisma, venueId, new Date());
}

export async function deleteDemoClone(prisma: PrismaClient, venueId: string): Promise<void> {
  await inVenueTransaction(prisma, venueId, async (tx) => {
    await wipeVenueContents(tx, venueId);
    await tx.venueMembership.deleteMany({ where: { venueId } });
    await tx.venue.delete({ where: { id: venueId } });
  });
}

export function newDemoSessionId(): string {
  return randomUUID().replaceAll("-", "").slice(0, 16);
}
