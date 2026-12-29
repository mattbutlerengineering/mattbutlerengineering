import {
  toDateString,
  type Reservation,
  type ReservationStatus,
  type Table,
  type TableShapeMetadata,
  type TableStatus,
  type TableFeature,
} from "@mbe/types";

/**
 * Prisma shape accepted by toTable — the minimal intersection of every
 * Prisma table row used in this service.
 */
export interface PrismaTableRow {
  id: string;
  name: string;
  tableNumber: string | null;
  capacity: number;
  minCovers: number;
  maxCovers: number | null;
  location: string | null;
  isActive: boolean;
  priority: number;
  status: string;
  venueId: string | null;
  floorPlanId: string | null;
  sectionId?: string | null;
  features?: string[];
  upgradeFeeCents?: number | null;
  minimumSpendCents?: number | null;
  shapeMetadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Prisma shape accepted by toReservation.
 * guest is optional so callers that do not include the relation still type-check.
 */
export interface PrismaReservationRow {
  /** Optional so callers that do not include the relation still type-check (#8667). */
  invites?: { revokedAt: Date | null; rsvps: { status: string }[] }[];
  id: string;
  date: Date;
  startTime: Date;
  endTime: Date;
  partySize: number;
  status: string;
  notes: string | null;
  cancellationReason: string | null;
  cancellationNote: string | null;
  occasion: string | null;
  seatingPreference: string | null;
  guestName: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  guestId: string | null;
  userId: string | null;
  /** Staff override reason; selected rows predating the column or partial selects omit it. */
  overrideReason?: string | null;
  /** The host the guest booked on (#7892); selected rows predating the column omit it. */
  originHost?: string | null;
  locale?: string;
  /** Booking channel attribution (#12879); selected rows predating the column omit it. */
  source?: string | null;
  tableId: string;
  table?: PrismaTableRow | null;
  combinationId?: string | null;
  combination?: { members: { tableId: string }[] } | null;
  preferredSectionId?: string | null;
  guest?: {
    visitCount: number;
    communicationPreference: string | null;
    unsubscribed?: boolean;
  } | null;
  venueId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Maps a Prisma table row to a domain Table. */
export function toTable(row: PrismaTableRow): Table {
  return {
    id: row.id,
    name: row.name,
    tableNumber: row.tableNumber,
    capacity: row.capacity,
    minCovers: row.minCovers,
    maxCovers: row.maxCovers,
    location: row.location,
    isActive: row.isActive,
    priority: row.priority,
    status: row.status as TableStatus,
    venueId: row.venueId,
    floorPlanId: row.floorPlanId,
    sectionId: row.sectionId ?? null,
    features: (row.features ?? []) as TableFeature[],
    upgradeFeeCents: row.upgradeFeeCents ?? null,
    minimumSpendCents: row.minimumSpendCents ?? null,
    shapeMetadata: row.shapeMetadata as TableShapeMetadata | null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Guest-facing reservation shape returned by the public manage-token routes
 * (GET/PATCH /public/v1/reservations/manage). Deliberately narrower than the
 * full domain Reservation: cancellation fields and guestPhone are withheld
 * from unauthenticated callers — a small security surface pinned by a test
 * in serializers.test.ts. Never widen this shape without updating that test.
 */
export interface ManagedReservationView {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  partySize: number;
  guestName: string | null;
  guestEmail: string | null;
  status: ReservationStatus;
  notes: string | null;
}

/** Narrows a domain Reservation to the guest-facing manage-token view. */
export function serializeManagedReservation(reservation: Reservation): ManagedReservationView {
  return {
    id: reservation.id,
    date: reservation.date,
    startTime: reservation.startTime,
    endTime: reservation.endTime,
    partySize: reservation.partySize,
    guestName: reservation.guestName,
    guestEmail: reservation.guestEmail,
    status: reservation.status,
    notes: reservation.notes,
  };
}

/**
 * The public widget's reply shape: the booking with its guest link withheld. A public caller
 * must not learn whether the venue recognised them — the 201 body is identical matched or not
 * (SC11) — so the link the service just made is scrubbed here, and only here, on the way out.
 */
export function withoutGuestLink(reservation: Reservation): Reservation {
  return { ...reservation, guestId: null, guest: null, overrideReason: null };
}

/** Maps a Prisma reservation row (with optional table/guest relations) to a domain Reservation. */
export function toReservation(row: PrismaReservationRow): Reservation {
  return {
    id: row.id,
    date: toDateString(row.date),
    startTime: row.startTime.toISOString(),
    endTime: row.endTime.toISOString(),
    partySize: row.partySize,
    status: row.status as ReservationStatus,
    notes: row.notes,
    cancellationReason: row.cancellationReason,
    cancellationNote: row.cancellationNote,
    occasion: row.occasion as Reservation["occasion"],
    seatingPreference: row.seatingPreference as Reservation["seatingPreference"],
    guestName: row.guestName,
    guestEmail: row.guestEmail,
    guestPhone: row.guestPhone,
    guestId: row.guestId,
    userId: row.userId,
    overrideReason: row.overrideReason ?? null,
    originHost: row.originHost ?? null,
    ...(row.locale !== undefined ? { locale: row.locale } : {}),
    source: (row.source as Reservation["source"]) ?? null,
    tableId: row.tableId,
    table: row.table ? toTable(row.table) : undefined,
    ...(row.combinationId !== undefined ? { combinationId: row.combinationId } : {}),
    ...(row.combination?.members.length
      ? { combinedTableIds: row.combination.members.map((m) => m.tableId) }
      : {}),
    ...(row.preferredSectionId !== undefined ? { preferredSectionId: row.preferredSectionId } : {}),
    guest: row.guest ?? null,
    inviteRsvp: toInviteRsvp(row),
    venueId: row.venueId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** IN count across the booking's live invites against the party size; null with no live invite. */
function toInviteRsvp(row: PrismaReservationRow): Reservation["inviteRsvp"] {
  const live = row.invites?.filter((invite) => invite.revokedAt === null) ?? [];
  if (live.length === 0) return null;
  const coming = live.flatMap((invite) => invite.rsvps).filter((r) => r.status === "IN");
  return { in: coming.length, partySize: row.partySize };
}
