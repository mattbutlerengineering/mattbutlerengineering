/**
 * SSE event catalog — the single source of truth for the server-sent event
 * vocabulary between services/reservations (emitter) and apps/hospitality
 * (useSSESync).
 *
 * One row per event: its name, its payload type (SsePayloadMap), and the
 * React Query keys a client invalidates when it arrives. The server's event
 * union and the client's subscription list, invalidation, and handler switch
 * are all derived from here, so adding live refresh for a new event is one
 * row and drifting either side is a type error.
 */

import type { Reservation, Table } from "./reservation.js";
import type { ReservationHold } from "./availability.js";
import type { FloorPlan } from "./floor-plan.js";
import type { LapsingGuest } from "./guest.js";
import type { TableStatusDelta } from "./table-status.js";

/**
 * A guest's night-of signal ("running late" / "arrived"). Information only —
 * the reservation is never mutated. `minutes` and `eta` (ISO instant) are
 * present only for `running-late`.
 */
export interface GuestSignalEventData {
  reservationId: string;
  kind: "running-late" | "arrived";
  minutes?: number;
  eta?: string;
}

/** What a staff member is looking at or acting on in Host Stand. */
export interface PresenceFocus {
  kind: "table" | "waitlist-entry" | "reservation";
  id: string;
}

export type PresenceAction = "viewing" | "seating";

/** One staff member's live presence marker. Never carries an email. */
export interface PresenceMarker {
  userId: string;
  /** Display name, or `null` when unknown (the client renders a translated fallback). */
  name: string | null;
  colorIndex: number;
  focus: PresenceFocus | null;
  action: PresenceAction;
}

/** Full presence snapshot for one venue (not a delta: a missed event self-heals). */
export interface PresenceChangedEventData {
  users: PresenceMarker[];
}

/** The venue whose waitlist changed. No party details: clients refetch the list. */
export interface WaitlistChangedEventData {
  venueId: string;
}

/** The venue whose tables, floor plans or sections changed. Clients refetch what they show. */
export interface FloorPlanChangedEventData {
  venueId: string;
}

/** The venue whose availability changed. Service screens refetch it; see the catalog row. */
export interface AvailabilityChangedEventData {
  venueId: string;
}

/** Payload carried in `data` for each SSE event name. */
export interface SsePayloadMap {
  "reservation:created": Reservation;
  "reservation:updated": Reservation;
  "reservation:cancelled": Reservation;
  "hold:created": ReservationHold;
  "hold:released": ReservationHold;
  "hold:confirmed": Reservation;
  "table:updated": Table;
  "floor-plan:created": FloorPlan;
  "floor-plan:changed": FloorPlanChangedEventData;
  "guest:lapsing": LapsingGuest[];
  "table-status:changed": TableStatusDelta[];
  "reservation:guest-signal": GuestSignalEventData;
  "presence:changed": PresenceChangedEventData;
  "waitlist:changed": WaitlistChangedEventData;
  "availability:changed": AvailabilityChangedEventData;
}

/** Every SSE event name the server can emit. */
export type SseEventName = keyof SsePayloadMap;

/**
 * Client query-key roots an SSE event may invalidate. Each value equals the
 * matching `*_QUERY_KEY` constant in apps/hospitality (pinned there by a
 * `satisfies` check and a test); @mbe/types never imports from an app.
 */
export type SseQueryKey =
  | "reservations"
  | "tables"
  | "floorPlans"
  | "floorPlan"
  | "floorPlanSections"
  | "activity"
  | "waitlist"
  | "deposits";

export interface SseEventDefinition {
  /** Query-key roots to invalidate when this event arrives (may be empty). */
  readonly invalidates: readonly SseQueryKey[];
}

/** The catalog. Exactly one row per SseEventName — a missing or extra row is a type error. */
export const SSE_EVENT_CATALOG = {
  // A walk-in is created already at its table (#14362). The quoted waits are worked out from the bookings and the tables (#14358).
  "reservation:created": { invalidates: ["reservations", "tables", "activity", "waitlist"] },
  // A booking moved to or from today takes its deposit along (#14961).
  "reservation:updated": { invalidates: ["reservations", "activity", "waitlist", "deposits"] },
  // Cancelling one table of an event moves its deposit to another (#14702).
  "reservation:cancelled": { invalidates: ["reservations", "activity", "waitlist", "deposits"] },
  "hold:created": { invalidates: [] },
  "hold:released": { invalidates: [] },
  // An online booking: it changes the quoted waits and may carry a deposit (#14961).
  "hold:confirmed": { invalidates: ["reservations", "activity", "waitlist", "deposits"] },
  // Clearing a table marks its party as gone on the bookings list (#14357).
  "table:updated": { invalidates: ["tables", "reservations", "activity", "waitlist"] },
  "floor-plan:created": { invalidates: ["floorPlans"] },
  // The editor reads one plan under its own key, apart from the list (#14886).
  "floor-plan:changed": { invalidates: ["floorPlans", "floorPlan", "floorPlanSections", "tables"] },
  // GET /guests/lapsing emits this, so refetching on it loops: read, event, read (#15237).
  "guest:lapsing": { invalidates: [] },
  "table-status:changed": { invalidates: [] },
  // Timeline bars read reservations; the floor plan reads tables + reservations.
  "reservation:guest-signal": { invalidates: ["reservations", "tables", "activity"] },
  // Ephemeral staff presence: carried in the event itself, nothing to refetch.
  "presence:changed": { invalidates: [] },
  "waitlist:changed": { invalidates: ["waitlist"] },
  // Refetched by the service screens only (`useLiveAvailability`). An open availability editor
  // saves its draft against the loaded version, so refreshing it here would let an old draft
  // overwrite a colleague's change instead of being refused (#14959).
  "availability:changed": { invalidates: [] },
} as const satisfies { readonly [K in SseEventName]: SseEventDefinition };

/** Every catalog event name, in catalog order — the client's subscription list. */
export const SSE_EVENT_NAMES = Object.keys(SSE_EVENT_CATALOG) as readonly SseEventName[];

/**
 * The wire envelope for one SSE event, as emitted by the server and parsed by
 * the client. A discriminated union over SseEventName: `type` selects `data`,
 * so `{ type: "guest:lapsing", data: someReservation }` is a type error.
 * Pass a single name (`SseEvent<"table:updated">`) to get one variant.
 */
export type SseEvent<K extends SseEventName = SseEventName> = {
  [N in K]: {
    type: N;
    venueId: string;
    timestamp: string;
    data: SsePayloadMap[N];
  };
}[K];
