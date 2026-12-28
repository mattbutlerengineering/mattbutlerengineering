import { describe, it, expect } from "vitest";
import { briefingEndpoints } from "./briefing.js";
import {
  reservationEventEndpoints,
  ReservationEventSchema,
  ReservationEventsQuerySchema,
} from "./reservation-events.js";
import { publicMenuEndpoints } from "./public-menus.js";
import { successResponse } from "./define.js";
import { BriefingEntrySchema } from "../schemas/briefing.js";
import { briefingQueryJsonSchema, toRequestJsonSchema } from "../schemas/index.js";

/** The keys `services/reservations/src/services/briefing.ts` maps, field by field. */
const MAPPED_ENTRY_KEYS = [
  "id",
  "date",
  "startTime",
  "endTime",
  "partySize",
  "status",
  "notes",
  "cancellationReason",
  "cancellationNote",
  "guestName",
  "guestId",
  "userId",
  "occasion",
  "seatingPreference",
  "tableId",
  "table",
  "joinedTableNames",
  "venueId",
  "createdAt",
  "updatedAt",
  "guest",
];
const MAPPED_TABLE_KEYS = [
  "id",
  "name",
  "tableNumber",
  "capacity",
  "minCovers",
  "maxCovers",
  "location",
  "isActive",
  "priority",
  "status",
  "venueId",
  "floorPlanId",
  "shapeMetadata",
  "createdAt",
  "updatedAt",
];
const MAPPED_GUEST_KEYS = [
  "id",
  "name",
  "visitCount",
  "lastVisit",
  "dietaryRestrictions",
  "notes",
  "staffNotes",
  "tags",
  "communicationPreference",
];

describe("briefingEndpoints", () => {
  it("is GET /api/v1/briefing with the query the route used", () => {
    const { list } = briefingEndpoints;
    expect(`${list.method} ${list.path}`).toBe("GET /api/v1/briefing");
    expect(toRequestJsonSchema(list.query)).toEqual(briefingQueryJsonSchema);
    expect(Object.keys(list.responses).sort()).toEqual(["200", "400", "401", "500"]);
  });

  it("allows exactly the keys the service maps, and never the guest's contact fields", () => {
    expect(Object.keys(BriefingEntrySchema.shape).sort()).toEqual([...MAPPED_ENTRY_KEYS].sort());
    expect(BriefingEntrySchema.shape.table.unwrap().keyof().options.sort()).toEqual(
      [...MAPPED_TABLE_KEYS, "sectionId", "features", "upgradeFeeCents", "minimumSpendCents"].sort()
    );
    expect(Object.keys(BriefingEntrySchema.shape.guest.unwrap().shape).sort()).toEqual(
      [...MAPPED_GUEST_KEYS].sort()
    );
    expect(Object.keys(BriefingEntrySchema.shape)).not.toContain("guestEmail");
    expect(Object.keys(BriefingEntrySchema.shape)).not.toContain("guestPhone");
  });
});

describe("reservationEventEndpoints", () => {
  const { list } = reservationEventEndpoints;

  it("is GET /api/v1/reservations/:id/events with the old statuses", () => {
    expect(`${list.method} ${list.path}`).toBe("GET /api/v1/reservations/:id/events");
    expect(Object.keys(list.responses).sort()).toEqual(["200", "400", "401", "403", "404"]);
    expect(successResponse(list).status).toBe(200);
  });

  it("derives the query schema the route used (limit 1..200 default 50, cursor minLength 1)", () => {
    expect(toRequestJsonSchema(ReservationEventsQuerySchema)).toMatchObject({
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
        cursor: { type: "string", minLength: 1 },
      },
    });
  });

  it("allows exactly the eight event keys the service sends", () => {
    expect(Object.keys(ReservationEventSchema.shape)).toEqual([
      "id",
      "kind",
      "actorType",
      "actorId",
      "actedVia",
      "fromState",
      "toState",
      "createdAt",
    ]);
  });
});

describe("publicMenuEndpoints", () => {
  it("declares the two guest reads under /public/v1/venues/:slug/menus", () => {
    const { list, get } = publicMenuEndpoints;
    expect(`${list.method} ${list.path}`).toBe("GET /public/v1/venues/:slug/menus");
    expect(`${get.method} ${get.path}`).toBe("GET /public/v1/venues/:slug/menus/:menuSlug");
    expect(Object.keys(list.responses)).toEqual(["200"]);
    expect(Object.keys(get.responses)).toEqual(["200", "404"]);
  });
});
