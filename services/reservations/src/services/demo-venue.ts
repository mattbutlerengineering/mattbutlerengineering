import type { Prisma, PrismaClient } from "../generated/prisma/index.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { planVenueMigration } from "./availability-migration.js";
import { writeInitialV2Config } from "./availability-config-rows-v2.js";
import { SEED_VENUES } from "../data/seed-venues.js";

/** Canonical public demo venue: `GET /api/v1/venues/by-slug/demo-bistro` must resolve in production (#9334). */
export const DEMO_VENUE_SLUG = "demo-bistro";
/** Fixed id so the row can be written inside its own RLS context (`venues` is keyed on its own id). */
export const DEMO_VENUE_ID = "demo-venue-bistro";

/** Template id or a per-session clone (`demo-session-…`). */
export function isDemoVenueId(venueId: string): boolean {
  return venueId === DEMO_VENUE_ID || venueId.startsWith("demo-session-");
}
const DEMO_GROUP_SLUG = "demo-dining";

const TEMPLATE = SEED_VENUES[0];
/** Fictional (555-0100..0199 is reserved) so the 12+ party "call the venue" link is not a dead end (#9998). */
const DEMO_PHONE = "(206) 555-0142";
/** Guests may book up to 30 days ahead; Monday is closed so closed-day handling is visible on the demo. */
const DEMO_SETTINGS = { ...TEMPLATE?.settings, maxAdvanceBooking: 30, phone: DEMO_PHONE };
const DEMO_HOURS = (TEMPLATE?.hours ?? []).map((h) =>
  h.dayOfWeek === 1 ? { ...h, openTime: "00:00", closeTime: "00:00", isClosed: true } : h
);
const DEMO_FLOOR_NAME = "Main Floor";

/** Varied capacities 2-10 so party-size availability is non-trivial. x/y are canvas coordinates. */
const DEMO_TABLES = [
  {
    name: "Table 1",
    tableNumber: "1",
    capacity: 2,
    minCovers: 1,
    maxCovers: 2,
    location: "window",
    shape: { shape: "circle", width: 60, height: 60, x: 80, y: 80 },
  },
  {
    name: "Table 2",
    tableNumber: "2",
    capacity: 2,
    minCovers: 1,
    maxCovers: 2,
    location: "window",
    shape: { shape: "circle", width: 60, height: 60, x: 80, y: 180 },
  },
  {
    name: "Table 3",
    tableNumber: "3",
    capacity: 4,
    minCovers: 2,
    maxCovers: 4,
    location: "center",
    shape: { shape: "square", width: 60, height: 60, x: 280, y: 120 },
  },
  {
    name: "Table 4",
    tableNumber: "4",
    capacity: 4,
    minCovers: 2,
    maxCovers: 4,
    location: "center",
    shape: { shape: "square", width: 60, height: 60, x: 280, y: 260 },
  },
  {
    name: "Booth A",
    tableNumber: "B1",
    capacity: 6,
    minCovers: 2,
    maxCovers: 6,
    location: "wall",
    shape: { shape: "rectangle", width: 80, height: 50, x: 520, y: 100 },
  },
  {
    name: "Private Room",
    tableNumber: "PR",
    capacity: 10,
    minCovers: 4,
    maxCovers: 10,
    location: "private",
    shape: { shape: "rectangle", width: 120, height: 80, x: 600, y: 420 },
  },
] as const;

/** One published ("ACTIVE") menu so `/hospitality/menu/demo-bistro` has something to render. */
const DEMO_MENU = {
  name: "Dinner",
  slug: "dinner",
  description: "Seasonal plates from the Demo Bistro kitchen.",
  sections: [
    {
      name: "Starters",
      items: [
        {
          name: "Burrata & Heirloom Tomato",
          description: "Basil oil, grilled sourdough",
          priceCents: 1400,
        },
        { name: "French Onion Soup", description: "Gruyère crouton", priceCents: 1100 },
      ],
    },
    {
      name: "Mains",
      items: [
        {
          name: "Pan-Roasted Salmon",
          description: "Lemon beurre blanc, seasonal greens",
          priceCents: 2800,
        },
        { name: "Steak Frites", description: "Hanger steak, herb butter", priceCents: 3200 },
        { name: "Wild Mushroom Risotto", description: "Parmesan, thyme", priceCents: 2400 },
      ],
    },
    {
      name: "Desserts",
      items: [
        {
          name: "Dark Chocolate Pot de Crème",
          description: "Sea salt, whipped cream",
          priceCents: 1000,
        },
        { name: "Lemon Tart", description: "Raspberry coulis", priceCents: 1000 },
      ],
    },
  ],
} as const;

/**
 * Idempotently creates the demo venue and its availability rows. Safe to re-run:
 * existing rows are left untouched. Writes run inside the venue's RLS context
 * (no BYPASSRLS), so it works against a FORCE'd production database.
 */
export async function ensureDemoVenue(prisma: PrismaClient): Promise<{ venueId: string }> {
  if (!TEMPLATE) throw new Error("No seed venue template available");
  const plan = planVenueMigration(
    {
      operatingHours: DEMO_HOURS,
      settings: DEMO_SETTINGS,
      ianaTimezone: TEMPLATE.ianaTimezone,
    },
    new Date()
  );
  if (plan.kind !== "migrate") throw new Error(`Demo venue hours unreadable: ${plan.reason}`);

  await inVenueTransaction(prisma, DEMO_VENUE_ID, async (tx) => {
    const group = await tx.venueGroup.upsert({
      where: { slug: DEMO_GROUP_SLUG },
      update: {},
      create: {
        name: "Demo Dining",
        slug: DEMO_GROUP_SLUG,
        settings: { timezone: TEMPLATE.ianaTimezone, weekStartsOn: 1, bookingWindowDays: 30 },
      },
    });
    const venue = await tx.venue.upsert({
      where: { id: DEMO_VENUE_ID },
      update: {},
      create: {
        id: DEMO_VENUE_ID,
        venueGroupId: group.id,
        name: "Demo Bistro",
        slug: DEMO_VENUE_SLUG,
        ianaTimezone: TEMPLATE.ianaTimezone,
        currencyCode: "USD",
        operatingHours: plan.projection as unknown as Prisma.InputJsonValue,
        settings: DEMO_SETTINGS,
        isDemo: true,
        demoTemplate: true,
      },
    });
    // A venue seeded before #9998 has no phone; add only that key, so an operator's phone or other edits stay.
    const current = (venue.settings ?? {}) as Record<string, unknown>;
    if (!current.phone) {
      await tx.venue.update({
        where: { id: DEMO_VENUE_ID },
        data: { settings: { ...current, phone: DEMO_PHONE } },
      });
    }
    if (!venue.isDemo || !venue.demoTemplate) {
      await tx.venue.update({
        where: { id: DEMO_VENUE_ID },
        data: { isDemo: true, demoTemplate: true },
      });
    }
    const rows = await tx.weeklySchedule.count({
      where: { venueId: DEMO_VENUE_ID, isDefault: true, archivedAt: null },
    });
    if (rows === 0) await writeInitialV2Config(tx, DEMO_VENUE_ID, plan.config);

    const floor =
      (await tx.floorPlan.findFirst({
        where: { venueId: DEMO_VENUE_ID, name: DEMO_FLOOR_NAME, archivedAt: null },
      })) ??
      (await tx.floorPlan.create({
        data: {
          venueId: DEMO_VENUE_ID,
          name: DEMO_FLOOR_NAME,
          isActive: true,
          layoutJson: { width: 800, height: 600, background: "#f5f5f5" },
        },
      }));
    for (const t of DEMO_TABLES) {
      await tx.table.upsert({
        where: { venueId_name: { venueId: DEMO_VENUE_ID, name: t.name } },
        update: {},
        create: {
          venueId: DEMO_VENUE_ID,
          floorPlanId: floor.id,
          name: t.name,
          tableNumber: t.tableNumber,
          capacity: t.capacity,
          minCovers: t.minCovers,
          maxCovers: t.maxCovers,
          location: t.location,
          shapeMetadata: t.shape,
          priority: t.location === "window" ? 2 : t.location === "private" ? 0 : 1,
        },
      });
    }

    // Only when the venue has no menu at all: a menu an operator edited or unpublished stays as is.
    const menus = await tx.menu.count({ where: { venueId: DEMO_VENUE_ID } });
    if (menus === 0) {
      await tx.menu.create({
        data: {
          venueId: DEMO_VENUE_ID,
          name: DEMO_MENU.name,
          slug: DEMO_MENU.slug,
          description: DEMO_MENU.description,
          status: "ACTIVE",
          sections: {
            create: DEMO_MENU.sections.map((section, sectionIndex) => ({
              venueId: DEMO_VENUE_ID,
              name: section.name,
              displayOrder: sectionIndex,
              items: {
                create: section.items.map((item, itemIndex) => ({
                  venueId: DEMO_VENUE_ID,
                  name: item.name,
                  description: item.description,
                  priceCents: item.priceCents,
                  displayOrder: itemIndex,
                })),
              },
            })),
          },
        },
      });
    }
  });
  return { venueId: DEMO_VENUE_ID };
}
