import type { FastifyInstance } from "fastify";
import {
  tableShapeMetadataJsonSchema,
  tableJsonSchema,
  reservationJsonSchema,
  paginationJsonSchema,
  problemDetailsJsonSchema,
  venueGroupJsonSchema,
  venueJsonSchema,
  guestJsonSchema,
  guestSegmentJsonSchema,
  floorPlanLayoutJsonSchema,
  floorPlanJsonSchema,
} from "@mbe/types";

// Re-export the derived JSON Schemas so existing imports continue to work.
export const TableShapeMetadataSchema = tableShapeMetadataJsonSchema;
export const TableSchema = tableJsonSchema;
export const ReservationSchema = reservationJsonSchema;
export const PaginationSchema = paginationJsonSchema;
// RFC 7807 problem-details (ADR-008) registered under the legacy "Error" $id so
// existing `$ref: "Error#"` response refs keep resolving; the wire shape is now
// RFC 7807 only, not the legacy { error, message, statusCode } envelope.
export const ErrorSchema = { ...problemDetailsJsonSchema, $id: "Error" } as const;
export const VenueGroupSchema = venueGroupJsonSchema;
export const VenueSchema = venueJsonSchema;
export const GuestSchema = guestJsonSchema;
export const GuestSegmentSchema = guestSegmentJsonSchema;
export const FloorPlanLayoutSchema = floorPlanLayoutJsonSchema;
export const FloorPlanSchema = floorPlanJsonSchema;

// Schema for ReservationHold. Its `$id` is the `ReservationHold#` ref endpoint
// definitions emit (`SHARED_RESPONSE_REFS`), pinned by `shared-response-refs.test.ts`.
export const HoldSchema = {
  $id: "ReservationHold",
  type: "object",
  description: "A temporary hold on a reservation slot",
  required: [
    "id",
    "venueId",
    "tableId",
    "date",
    "startTime",
    "endTime",
    "partySize",
    "sessionId",
    "expiresAt",
    "createdAt",
  ],
  properties: {
    id: { type: "string", description: "Unique identifier for the hold" },
    venueId: { type: "string", description: "ID of the venue" },
    tableId: { type: "string", description: "ID of the held table" },
    combinationId: {
      type: ["string", "null"],
      description: "ID of the held joinable table combination, if any",
    },
    preferredSectionId: {
      type: ["string", "null"],
      description: "ID of the guest's preferred floor-plan section, if any",
    },
    date: { type: "string", format: "date", description: "Reservation date" },
    startTime: {
      type: "string",
      format: "date-time",
      description: "Start time",
    },
    endTime: { type: "string", format: "date-time", description: "End time" },
    partySize: { type: "integer", description: "Number of guests" },
    sessionId: { type: "string", description: "Session identifier" },
    expiresAt: {
      type: "string",
      format: "date-time",
      description: "When the hold expires",
    },
    createdAt: {
      type: "string",
      format: "date-time",
      description: "When the hold was created",
    },
    upgradeFeeCents: {
      type: ["integer", "null"],
      minimum: 0,
      maximum: 2_147_483_647,
      description:
        "Snapshotted seat-selection upgrade fee in cents when a paid table was explicitly chosen",
    },
  },
} as const;

export function registerSchemas(fastify: FastifyInstance) {
  fastify.addSchema(TableShapeMetadataSchema);
  fastify.addSchema(TableSchema);
  fastify.addSchema(ReservationSchema);
  fastify.addSchema(PaginationSchema);
  fastify.addSchema(ErrorSchema);
  fastify.addSchema(VenueGroupSchema);
  fastify.addSchema(VenueSchema);
  fastify.addSchema(GuestSchema);
  fastify.addSchema(GuestSegmentSchema);
  fastify.addSchema(FloorPlanLayoutSchema);
  fastify.addSchema(FloorPlanSchema);
  fastify.addSchema(HoldSchema);
}
