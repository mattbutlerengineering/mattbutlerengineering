/**
 * JSON Schema derived from Zod schemas — single source of truth.
 *
 * Services import these for Fastify schema registration instead of
 * maintaining hand-written JSON Schema that can drift from Zod.
 */
import { toJSONSchema, type ZodType } from "zod";

import { UserPreferencesSchema, UserSchema } from "./user.js";
import { ReservationSchema, ReservationHoldSchema } from "./reservation.js";
import {
  TableSchema,
  TableShapeMetadataSchema,
  FloorPlanLayoutSchema,
  FloorPlanSchema,
} from "./floor-plan.js";
import {
  CreateFloorPlanSectionRequestSchema,
  UpdateFloorPlanSectionRequestSchema,
  ReorderFloorPlanSectionsRequestSchema,
  AssignSectionTablesRequestSchema,
  FloorPlanSectionListQuerySchema,
  FloorPlanSectionVenueQuerySchema,
} from "./floor-plan-section.js";
import {
  VenueTeamSchema,
  UpdateTeamMemberRoleRequestSchema,
  UpdateVenueTeamRequestSchema,
} from "./venue-team.js";
import {
  AccessTokenSchema,
  CreateAccessTokenRequestSchema,
  MintedAccessTokenSchema,
} from "./access-token.js";
import {
  AgentSessionSchema,
  AgentSessionEventSchema,
  CreateAgentSessionRequestSchema,
} from "./agent.js";
import {
  VenueGroupSchema,
  VenueSchema,
  PublicVenueSchema,
  PublicVenueConfigSchema,
} from "./venue.js";
import { GuestSchema, GuestSegmentSchema, GuestRecognitionSchema } from "./guest.js";
import {
  MenuVenueQuerySchema,
  PublicMenuSchema,
  PublicMenuDetailSchema,
  CreateMenuRequestSchema,
  UpdateMenuRequestSchema,
  CreateMenuSectionRequestSchema,
  UpdateMenuSectionRequestSchema,
  CreateMenuItemRequestSchema,
  UpdateMenuItemRequestSchema,
  ReorderMenuRequestSchema,
} from "./menu.js";
import { WaitlistJoinResultSchema, WaitlistEstimateSchema } from "./waitlist.js";
import { EventRequestBodySchema, EventRequestResultSchema } from "./event-request.js";
import { ProblemDetailsSchema } from "./api.js";
import { PaginationSchema } from "./common.js";
import {
  PublicAvailabilityDatesResponseSchema,
  PublicAvailabilityResponseSchema,
} from "./availability-response.js";
import {
  ListReservationsQuerySchema,
  ListMyReservationsQuerySchema,
  WalkInBodySchema,
  CreateReservationBodySchema,
  UpdateReservationBodySchema,
  BriefingQuerySchema,
  EventsStreamQuerySchema,
  PresenceHeartbeatBodySchema,
  TestEventBodySchema,
  ListFloorPlansQuerySchema,
  CreateFloorPlanBodySchema,
  UpdateFloorPlanBodySchema,
  UpdateTablePositionsBodySchema,
  AssignTableBodySchema,
  ListGuestsQuerySchema,
  SearchGuestsQuerySchema,
  GuestSegmentsQuerySchema,
  CreateGuestBodySchema,
  FindOrCreateGuestBodySchema,
  UpdateGuestBodySchema,
  AddGuestNoteBodySchema,
  LapsingGuestsQuerySchema,
  CreateHoldBodySchema,
  ConfirmHoldBodySchema,
  CreateDepositBodySchema,
  ListTablesQuerySchema,
  CreateTableBodySchema,
  UpdateTableBodySchema,
  UpdateTableStatusBodySchema,
  ListVenueGroupsQuerySchema,
  CreateVenueGroupBodySchema,
  UpdateVenueGroupBodySchema,
  ListVenuesQuerySchema,
  CreateVenueBodySchema,
  UpdateVenueBodySchema,
  CreateWaitlistBodySchema,
  ListWaitlistQuerySchema,
  PublicAvailabilityQuerySchema,
  PublicAvailabilityDatesQuerySchema,
  PublicTableMapQuerySchema,
  PublicDepositBodySchema,
  PublicGuestRecognitionQuerySchema,
  PublicHoldBodySchema,
  PublicHoldConfirmBodySchema,
  PublicReservationBodySchema,
  PublicUnsubscribeQuerySchema,
  PublicWaitlistBodySchema,
  ModifyReservationBodySchema,
  CancelReservationBodySchema,
} from "./reservation-requests.js";

/**
 * Recursively strip `additionalProperties` and `propertyNames` from a JSON Schema
 * object.
 *
 * Zod 4's `toJSONSchema` emits `additionalProperties: false` for objects and
 * `propertyNames` for `Record<string, unknown>` types. Both cause AJV strict mode
 * warnings and are unnecessary for Fastify response schemas (the old hand-written
 * schemas never restricted additional properties or property names).
 *
 * With `keepRecordValues` (response schemas), an object-valued
 * `additionalProperties` — what `z.record(...)` emits — survives: without it
 * fast-json-stringify sees a bare `type: "object"` and serializes `{}`, dropping
 * every stored key (#10512). Only `false` (closed objects) is still stripped.
 */
function stripAdditionalProperties(
  obj: Record<string, unknown>,
  keepRecordValues = false
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (key === "propertyNames") continue;
    if (key === "additionalProperties") {
      const isRecordValue = value !== null && typeof value === "object" && !Array.isArray(value);
      if (!(keepRecordValues && isRecordValue)) continue;
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      result[key] = stripAdditionalProperties(value as Record<string, unknown>, keepRecordValues);
    } else if (Array.isArray(value)) {
      result[key] = value.map((item) =>
        item !== null && typeof item === "object" && !Array.isArray(item)
          ? stripAdditionalProperties(item as Record<string, unknown>, keepRecordValues)
          : item
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Recursively remove constraints Zod 4 adds that the hand-written request
 * schemas never had, so derived request schemas stay wire-identical:
 *
 * - `pattern` on a node that also carries `format` — Zod's `z.email()` /
 *   `z.iso.datetime()` emit BOTH a `format` and a stricter `pattern`. Fastify
 *   enforces `format` via ajv-formats, registered explicitly in
 *   packages/service-bootstrap/src/create-service-app.ts (see #5805), and the
 *   old inline schemas were `format`-only; the extra `pattern` would reject
 *   previously-valid inputs (e.g. `a#b@example.com`, basic-offset/leap-second
 *   date-times).
 * - `minimum`/`maximum` equal to ±`Number.MAX_SAFE_INTEGER` — the sentinel
 *   bounds Zod injects for `z.number().int()`; the old integer schemas were
 *   unbounded. Explicit bounds (e.g. `max(20)`) are untouched.
 */
function stripRequestOverConstraints(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const hasFormat = typeof obj.format === "string";
  for (const [key, value] of Object.entries(obj)) {
    if (key === "pattern" && hasFormat) continue;
    if (
      (key === "maximum" && value === Number.MAX_SAFE_INTEGER) ||
      (key === "minimum" && value === -Number.MAX_SAFE_INTEGER)
    ) {
      continue;
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      result[key] = stripRequestOverConstraints(value as Record<string, unknown>);
    } else if (Array.isArray(value)) {
      result[key] = value.map((item) =>
        item !== null && typeof item === "object" && !Array.isArray(item)
          ? stripRequestOverConstraints(item as Record<string, unknown>)
          : item
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Convert a Zod schema to a Fastify-compatible JSON Schema with `$id`.
 *
 * Uses Zod 4's built-in `toJSONSchema` targeting JSON Schema draft-07
 * (Fastify's default), strips `$schema` and `additionalProperties`.
 */
function toFastifyJsonSchema(id: string, zodSchema: ZodType, keepRecordValues = false) {
  const raw = toJSONSchema(zodSchema, {
    target: "draft-07",
    unrepresentable: "any",
  });
  // `keepRecordValues`: free-form `settings` records, or fast-json-stringify serializes `{}` (#10617).
  const cleaned = stripAdditionalProperties(raw as Record<string, unknown>, keepRecordValues);
  const { $schema: _, ...rest } = cleaned;
  return { $id: id, ...rest };
}

/**
 * Derive a Fastify request-schema (body / querystring) JSON Schema from a Zod
 * schema.
 *
 * Unlike {@link toFastifyJsonSchema} this deliberately omits `$id`: request
 * schemas are attached inline to a single route (and some — e.g. pagination
 * querystrings — are reused across routes), so a `$id` would either be dead
 * weight or trigger AJV "schema already exists" collisions on reuse.
 *
 * `additionalProperties` is stripped so request payloads stay permissive
 * (the previous hand-written schemas never restricted extra properties).
 * Querystring string values are coerced by Fastify's AJV (`coerceTypes`),
 * so query params modelled as `z.string()` keep arriving as strings while
 * `z.coerce.number()` fields derive to `type: "number"` and coerce on input.
 */
export function toRequestJsonSchema(zodSchema: ZodType): Record<string, unknown> {
  const raw = toJSONSchema(zodSchema, {
    target: "draft-07",
    unrepresentable: "any",
  });
  const cleaned = stripRequestOverConstraints(
    stripAdditionalProperties(raw as Record<string, unknown>)
  );
  const { $schema: _schema, $id: _id, ...rest } = cleaned;
  return rest;
}

const UNION_KEYS = new Set(["anyOf", "oneOf"]);

/**
 * Recursively drop object-level `required` arrays (property maps are untouched).
 *
 * `required` on a direct `anyOf`/`oneOf` branch is kept: without it every
 * branch of a union of objects matches any object, and fast-json-stringify
 * serialises with the first branch, dropping the other branches' keys (#7722).
 * A branch is only chosen when the data satisfies it, so this cannot make a
 * well-formed response throw; nested objects inside a branch are still stripped.
 */
function stripRequired(
  obj: Record<string, unknown>,
  isUnionBranch = false
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (key === "required" && Array.isArray(value) && !isUnionBranch) continue;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      result[key] = stripRequired(value as Record<string, unknown>);
    } else if (Array.isArray(value)) {
      const branches = UNION_KEYS.has(key);
      result[key] = value.map((item) =>
        item !== null && typeof item === "object" && !Array.isArray(item)
          ? stripRequired(item as Record<string, unknown>, branches)
          : item
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Rewrite OpenAPI 3.0's boolean exclusive bound (`minimum: 0, exclusiveMinimum: true`,
 * what `.positive()` / `.gt()` emit) as the numeric form (`exclusiveMinimum: 0`).
 * fast-json-stringify validates its schema as draft-07, rejects the boolean
 * ("exclusiveMinimum must be number") and answers the first response with a 500.
 */
function numericExclusiveBounds(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      result[key] = numericExclusiveBounds(value as Record<string, unknown>);
    } else if (Array.isArray(value)) {
      result[key] = value.map((item) =>
        item !== null && typeof item === "object" && !Array.isArray(item)
          ? numericExclusiveBounds(item as Record<string, unknown>)
          : item
      );
    } else {
      result[key] = value;
    }
  }
  for (const [flag, bound] of [
    ["exclusiveMinimum", "minimum"],
    ["exclusiveMaximum", "maximum"],
  ] as const) {
    if (result[flag] === true && typeof result[bound] === "number") {
      result[flag] = result[bound];
      delete result[bound];
    }
  }
  return result;
}

/**
 * Derive a Fastify route *response* JSON Schema from an endpoint
 * definition's Zod body (server side of `registerEndpoint`).
 *
 * - Target `openapi-3.0`, so a nullable field is `{ type, nullable: true }` —
 *   the spelling the hand-written route schemas use.
 * - Shared entities listed in {@link SHARED_RESPONSE_REFS} become
 *   `$ref: "<Id>#"`, so routes keep pointing at the registered `Guest#` etc.
 *   A schema that is only a *copy* of an entity (e.g. `GuestSchema.extend()`)
 *   is a different Zod object and inlines.
 * - Exclusive bounds are numeric (`exclusiveMinimum: 0`), see {@link numericExclusiveBounds}.
 * - No `required` and no `additionalProperties`: the hand-written response
 *   schemas declare neither, and emitting `required` would make
 *   fast-json-stringify throw (500) on any omitted field.
 */
export function toResponseJsonSchema(zodSchema: ZodType): Record<string, unknown> {
  const raw = toJSONSchema(zodSchema, {
    target: "openapi-3.0",
    unrepresentable: "any",
    override: (ctx) => {
      const ref = SHARED_RESPONSE_REFS.get(ctx.zodSchema);
      if (!ref) return;
      // Zod's override hook is mutate-in-place by contract.
      for (const key of Object.keys(ctx.jsonSchema)) delete ctx.jsonSchema[key];
      ctx.jsonSchema.$ref = ref;
    },
  });
  const cleaned = numericExclusiveBounds(
    stripRequired(stripAdditionalProperties(raw as Record<string, unknown>, true))
  );
  const { $schema: _schema, ...rest } = cleaned;
  return rest;
}

// ── User schemas ──────────────────────────────────────────────
export const userPreferencesJsonSchema = toFastifyJsonSchema(
  "UserPreferences",
  UserPreferencesSchema
);

export const userJsonSchema = toFastifyJsonSchema("User", UserSchema);

// ── Reservation schemas ───────────────────────────────────────
export const tableShapeMetadataJsonSchema = toFastifyJsonSchema(
  "TableShapeMetadata",
  TableShapeMetadataSchema
);

export const tableJsonSchema = toFastifyJsonSchema("Table", TableSchema);

export const reservationJsonSchema = toFastifyJsonSchema("Reservation", ReservationSchema);

// ── Venue schemas ─────────────────────────────────────────────
export const venueGroupJsonSchema = toFastifyJsonSchema("VenueGroup", VenueGroupSchema, true);

export const venueJsonSchema = toFastifyJsonSchema("Venue", VenueSchema, true);

export const publicVenueJsonSchema = toFastifyJsonSchema("PublicVenue", PublicVenueSchema);

export const publicVenueConfigJsonSchema = toFastifyJsonSchema(
  "PublicVenueConfig",
  PublicVenueConfigSchema
);

/** `$id` of the hand-written hold schema the reservations holds plugin registers. */
export const RESERVATION_HOLD_SCHEMA_ID = "ReservationHold";

// ── Guest schemas ─────────────────────────────────────────────
export const guestJsonSchema = toFastifyJsonSchema("Guest", GuestSchema);

export const guestSegmentJsonSchema = toFastifyJsonSchema("GuestSegment", GuestSegmentSchema);

/**
 * Zod entity → registered Fastify schema `$id` reference, for
 * {@link toResponseJsonSchema}. Kept beside the `toFastifyJsonSchema` calls
 * that assign those `$id`s so the two are edited together.
 */
export const SHARED_RESPONSE_REFS: ReadonlyMap<unknown, string> = new Map<unknown, string>([
  [GuestSchema, `${guestJsonSchema.$id}#`],
  [GuestSegmentSchema, `${guestSegmentJsonSchema.$id}#`],
  [ReservationSchema, `${reservationJsonSchema.$id}#`],
  // Registered by the reservations holds plugin (hand-written, routes/holds.ts);
  // that service's tests pin its `$id` to this ref.
  [ReservationHoldSchema, `${RESERVATION_HOLD_SCHEMA_ID}#`],
]);

export const guestRecognitionJsonSchema = toFastifyJsonSchema(
  "GuestRecognition",
  GuestRecognitionSchema
);

// ── Waitlist schemas ──────────────────────────────────────────
export const waitlistJoinResultJsonSchema = toFastifyJsonSchema(
  "WaitlistJoinResult",
  WaitlistJoinResultSchema
);

export const waitlistEstimateJsonSchema = toFastifyJsonSchema(
  "WaitlistEstimate",
  WaitlistEstimateSchema
);

// ── Event request schemas ─────────────────────────────────────
export const eventRequestResultJsonSchema = toFastifyJsonSchema(
  "EventRequestResult",
  EventRequestResultSchema
);
export const eventRequestBodyJsonSchema = toRequestJsonSchema(EventRequestBodySchema);

// ── Floor plan schemas ────────────────────────────────────────
export const floorPlanLayoutJsonSchema = toFastifyJsonSchema(
  "FloorPlanLayout",
  FloorPlanLayoutSchema
);

export const floorPlanJsonSchema = toFastifyJsonSchema("FloorPlan", FloorPlanSchema);

// ── Agent schemas ─────────────────────────────────────────────
export const sessionJsonSchema = toFastifyJsonSchema("Session", AgentSessionSchema);

export const sessionEventJsonSchema = toFastifyJsonSchema("SessionEvent", AgentSessionEventSchema);

export const createSessionBodyJsonSchema = toFastifyJsonSchema(
  "CreateSessionBody",
  CreateAgentSessionRequestSchema
);

// ── Shared schemas ────────────────────────────────────────────
export const paginationJsonSchema = toFastifyJsonSchema("Pagination", PaginationSchema);

export const problemDetailsJsonSchema = toFastifyJsonSchema("ProblemDetails", ProblemDetailsSchema);

// ── Reservations-service request schemas (derived from Zod) ───
// Body / querystring JSON Schema for the reservations routes. `$id`-less so
// they can be attached inline (and reused) without AJV collisions.
export const listReservationsQueryJsonSchema = toRequestJsonSchema(ListReservationsQuerySchema);
export const listMyReservationsQueryJsonSchema = toRequestJsonSchema(ListMyReservationsQuerySchema);
export const walkInBodyJsonSchema = toRequestJsonSchema(WalkInBodySchema);
export const createReservationBodyJsonSchema = toRequestJsonSchema(CreateReservationBodySchema);
export const updateReservationBodyJsonSchema = toRequestJsonSchema(UpdateReservationBodySchema);

export const briefingQueryJsonSchema = toRequestJsonSchema(BriefingQuerySchema);

export const eventsStreamQueryJsonSchema = toRequestJsonSchema(EventsStreamQuerySchema);
export const presenceHeartbeatBodyJsonSchema = toRequestJsonSchema(PresenceHeartbeatBodySchema);
export const testEventBodyJsonSchema = toRequestJsonSchema(TestEventBodySchema);

export const listFloorPlansQueryJsonSchema = toRequestJsonSchema(ListFloorPlansQuerySchema);
export const menuVenueQueryJsonSchema = toRequestJsonSchema(MenuVenueQuerySchema);
/** Response schemas: fast-json-stringify drops any field not listed, so internals cannot leak. */
export const publicMenuResponseJsonSchema = toResponseJsonSchema(PublicMenuSchema);
export const publicMenuDetailResponseJsonSchema = toResponseJsonSchema(PublicMenuDetailSchema);
export const floorPlanSectionListQueryJsonSchema = toRequestJsonSchema(
  FloorPlanSectionListQuerySchema
);
export const floorPlanSectionVenueQueryJsonSchema = toRequestJsonSchema(
  FloorPlanSectionVenueQuerySchema
);
export const createFloorPlanSectionBodyJsonSchema = toRequestJsonSchema(
  CreateFloorPlanSectionRequestSchema
);
export const updateFloorPlanSectionBodyJsonSchema = toRequestJsonSchema(
  UpdateFloorPlanSectionRequestSchema
);
export const reorderFloorPlanSectionsBodyJsonSchema = toRequestJsonSchema(
  ReorderFloorPlanSectionsRequestSchema
);
export const assignSectionTablesBodyJsonSchema = toRequestJsonSchema(
  AssignSectionTablesRequestSchema
);
export const venueTeamResponseJsonSchema = toResponseJsonSchema(VenueTeamSchema);
export const updateTeamMemberRoleBodyJsonSchema = toRequestJsonSchema(
  UpdateTeamMemberRoleRequestSchema
);
export const updateVenueTeamBodyJsonSchema = toRequestJsonSchema(UpdateVenueTeamRequestSchema);
export const accessTokenResponseJsonSchema = toResponseJsonSchema(AccessTokenSchema);
export const mintedAccessTokenResponseJsonSchema = toResponseJsonSchema(MintedAccessTokenSchema);
export const createAccessTokenBodyJsonSchema = toRequestJsonSchema(CreateAccessTokenRequestSchema);
export const createMenuBodyJsonSchema = toRequestJsonSchema(CreateMenuRequestSchema);
export const updateMenuBodyJsonSchema = toRequestJsonSchema(UpdateMenuRequestSchema);
export const createMenuSectionBodyJsonSchema = toRequestJsonSchema(CreateMenuSectionRequestSchema);
export const updateMenuSectionBodyJsonSchema = toRequestJsonSchema(UpdateMenuSectionRequestSchema);
export const createMenuItemBodyJsonSchema = toRequestJsonSchema(CreateMenuItemRequestSchema);
export const updateMenuItemBodyJsonSchema = toRequestJsonSchema(UpdateMenuItemRequestSchema);
export const reorderMenuBodyJsonSchema = toRequestJsonSchema(ReorderMenuRequestSchema);
export const createFloorPlanBodyJsonSchema = toRequestJsonSchema(CreateFloorPlanBodySchema);
export const updateFloorPlanBodyJsonSchema = toRequestJsonSchema(UpdateFloorPlanBodySchema);
export const updateTablePositionsBodyJsonSchema = toRequestJsonSchema(
  UpdateTablePositionsBodySchema
);
export const assignTableBodyJsonSchema = toRequestJsonSchema(AssignTableBodySchema);

export const listGuestsQueryJsonSchema = toRequestJsonSchema(ListGuestsQuerySchema);
export const searchGuestsQueryJsonSchema = toRequestJsonSchema(SearchGuestsQuerySchema);
export const guestSegmentsQueryJsonSchema = toRequestJsonSchema(GuestSegmentsQuerySchema);
export const createGuestBodyJsonSchema = toRequestJsonSchema(CreateGuestBodySchema);
export const findOrCreateGuestBodyJsonSchema = toRequestJsonSchema(FindOrCreateGuestBodySchema);
export const updateGuestBodyJsonSchema = toRequestJsonSchema(UpdateGuestBodySchema);
export const addGuestNoteBodyJsonSchema = toRequestJsonSchema(AddGuestNoteBodySchema);
export const lapsingGuestsQueryJsonSchema = toRequestJsonSchema(LapsingGuestsQuerySchema);

export const createHoldBodyJsonSchema = toRequestJsonSchema(CreateHoldBodySchema);
export const confirmHoldBodyJsonSchema = toRequestJsonSchema(ConfirmHoldBodySchema);

export const createDepositBodyJsonSchema = toRequestJsonSchema(CreateDepositBodySchema);

export const listTablesQueryJsonSchema = toRequestJsonSchema(ListTablesQuerySchema);
export const createTableBodyJsonSchema = toRequestJsonSchema(CreateTableBodySchema);
export const updateTableBodyJsonSchema = toRequestJsonSchema(UpdateTableBodySchema);
export const updateTableStatusBodyJsonSchema = toRequestJsonSchema(UpdateTableStatusBodySchema);

export const listVenueGroupsQueryJsonSchema = toRequestJsonSchema(ListVenueGroupsQuerySchema);
export const createVenueGroupBodyJsonSchema = toRequestJsonSchema(CreateVenueGroupBodySchema);
export const updateVenueGroupBodyJsonSchema = toRequestJsonSchema(UpdateVenueGroupBodySchema);
export const listVenuesQueryJsonSchema = toRequestJsonSchema(ListVenuesQuerySchema);
export const createVenueBodyJsonSchema = toRequestJsonSchema(CreateVenueBodySchema);
export const updateVenueBodyJsonSchema = toRequestJsonSchema(UpdateVenueBodySchema);

export const createWaitlistBodyJsonSchema = toRequestJsonSchema(CreateWaitlistBodySchema);
export const listWaitlistQueryJsonSchema = toRequestJsonSchema(ListWaitlistQuerySchema);

export const publicAvailabilityQueryJsonSchema = toRequestJsonSchema(PublicAvailabilityQuerySchema);
export const publicTableMapQueryJsonSchema = toRequestJsonSchema(PublicTableMapQuerySchema);
export const publicAvailabilityDatesQueryJsonSchema = toRequestJsonSchema(
  PublicAvailabilityDatesQuerySchema
);
export const publicAvailabilityDatesResponseJsonSchema = toResponseJsonSchema(
  PublicAvailabilityDatesResponseSchema
);
export const publicAvailabilityResponseJsonSchema = toResponseJsonSchema(
  PublicAvailabilityResponseSchema
);
export const publicDepositBodyJsonSchema = toRequestJsonSchema(PublicDepositBodySchema);
export const publicGuestRecognitionQueryJsonSchema = toRequestJsonSchema(
  PublicGuestRecognitionQuerySchema
);
export const publicHoldBodyJsonSchema = toRequestJsonSchema(PublicHoldBodySchema);
export const publicHoldConfirmBodyJsonSchema = toRequestJsonSchema(PublicHoldConfirmBodySchema);
export const publicReservationBodyJsonSchema = toRequestJsonSchema(PublicReservationBodySchema);
export const publicUnsubscribeQueryJsonSchema = toRequestJsonSchema(PublicUnsubscribeQuerySchema);
export const publicWaitlistBodyJsonSchema = toRequestJsonSchema(PublicWaitlistBodySchema);
export const modifyReservationBodyJsonSchema = toRequestJsonSchema(ModifyReservationBodySchema);
export const cancelReservationBodyJsonSchema = toRequestJsonSchema(CancelReservationBodySchema);
