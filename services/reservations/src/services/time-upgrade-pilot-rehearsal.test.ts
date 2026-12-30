/**
 * End-to-end single-venue pilot rehearsal suite for reservation time upgrades (#13125, part of #13115).
 *
 * Exercises the real production orchestration in-process over a stateful, serialized
 * in-memory relational store that mirrors the real-Postgres lock, uniqueness, and
 * rollback semantics (`venues` row lock, conflict check, CAS counters, atomic write
 * bundle, post-commit notification dispatch, host-stand live view, and disjoint
 * aggregate pilot reporting):
 *
 *   1. Full primary scenario: 8:30 PM confirmed + 7:00 PM explicitly approved ->
 *      7:00 PM cancellation -> exactly one move -> email notice dispatched +
 *      reminder jobs reconciled -> host-stand update visible -> 8:30 PM reopened
 *      and booked/completed by another party -> disjoint pilot accounting.
 *   2. Direct 7:00 PM fill control: direct booking wins / occupies 7:00 PM ->
 *      no upgrade move executes, accounting stays distinct.
 *   3. Unfilled 8:30 PM slot: moved guest's vacated 8:30 PM slot stays cleanly
 *      open with no orphan holds and zero subsequent covers.
 *   4. No-consent path: unapproved reservation (and explicit_opt_in: false row)
 *      is never moved automatically when 7:00 PM opens.
 *   5. Mid-pilot pause / kill-switch: disabling time upgrades mid-pilot stops
 *      all new moves while committed moves stay intact and visible, hosts
 *      without emergency-close flag cannot pause, and failed notices stay
 *      actionable via manual host follow-up.
 *   6. Concurrency & safety: competing parties racing on the same 7:00 PM
 *      cancellation, duplicate event replays, and concurrent terms changes
 *      produce zero double assignments, zero changed terms, and zero
 *      unauthorized moves.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VenueSettings } from "@mbe/types";
import type * as AvailabilityModule from "@mbe/availability";

// ---------------------------------------------------------------------------
// Stateful in-memory store mirroring the reservations Postgres schema
// ---------------------------------------------------------------------------

type TimeUpgradeMode = "DISABLED" | "OBSERVATION" | "ACTIVE";
type AuthStatus = "ACTIVE" | "WITHDRAWN" | "EXPIRED" | "CONSUMED";
type NotifStatus = "PENDING" | "PROCESSING" | "SENT" | "FAILED" | "CANCELLED";

interface StoreVenue {
  id: string;
  name: string;
  timeUpgradeMode: TimeUpgradeMode;
  hostEmergencyClose: boolean;
  ianaTimezone: string;
  settings: VenueSettings | null;
  updatedAt: Date;
}

interface StoreTable {
  id: string;
  venueId: string;
  isActive: boolean;
  capacity: number;
  minCovers: number;
  maxCovers: number | null;
  priority: number;
  features: string[];
  upgradeFeeCents: number | null;
  minimumSpendCents: number | null;
}

interface StoreReservation {
  id: string;
  venueId: string;
  status: string;
  date: Date;
  startTime: Date;
  endTime: Date;
  partySize: number;
  tableId: string;
  combinationId: string | null;
  eventId: string | null;
  experience: unknown;
  preferredSectionId: string | null;
  seatingPreference: string | null;
  overrideReason: string | null;
  overrideLimits: string[];
  memberWindow: boolean;
  guestName: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  communicationPreference: "email_only" | "sms_only" | "both" | null;
  originHost: string | null;
  source: string | null;
  hasDeposit: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface StoreAuth {
  id: string;
  venueId: string;
  reservationId: string;
  status: AuthStatus;
  explicitOptIn: boolean;
  serviceDate: string;
  originalStartTime: Date;
  originalEndTime: Date;
  targetStartTime: Date;
  targetEndTime: Date;
  targetLocalTime: string;
  ianaTimezone: string;
  partySize: number;
  durationMinutes: number;
  version: number;
  authorizedAt: Date;
  expiresAt: Date;
  withdrawnAt: Date | null;
  withdrawalReason: string | null;
  expiredAt: Date | null;
  expiredReason: string | null;
  consumedAt: Date | null;
  updatedAt: Date;
}

interface StoreEvent {
  id: string;
  venueId: string;
  reservationId: string;
  kind: string;
  actorType: string;
  actorId: string | null;
  fromState: unknown;
  toState: unknown;
  createdAt: Date;
}

interface StoreNotification {
  id: string;
  venueId: string;
  reservationId: string;
  authorizationId: string;
  openingEventKey: string;
  kind: string;
  status: NotifStatus;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  attempts: number;
  lastError: string | null;
  sentAt: Date | null;
  updatedAt: Date;
}

interface StoreOpeningEvent {
  id: string;
  venueId: string;
  eventKey: string;
  source: string;
  serviceDate: string;
  slotStartTime: Date;
  slotEndTime: Date | null;
  tableId: string | null;
  sourceReservationId: string | null;
  sourceHoldId: string | null;
  mode: TimeUpgradeMode;
  outcome:
    | "MATCHED_MOVED"
    | "OBSERVED_MATCH"
    | "OBSERVED_NO_MATCH"
    | "NO_MATCH"
    | "STALE"
    | "SKIPPED_RECURSION";
  matchedAuthorizationId: string | null;
  matchedReservationId: string | null;
  reason: string | null;
  occurredAt: Date;
}

interface StoreHold {
  id: string;
  venueId: string;
  tableId: string;
  startTime: Date;
  endTime: Date;
  expiresAt: Date;
}

interface StoreSlotAlert {
  id: string;
  venueId: string;
  date: string;
  status: "WAITING" | "NOTIFIED" | "CLAIMED" | "CANCELLED" | "EXPIRED";
  notifiedAt: Date | null;
}

interface RehearsalStore {
  seq: number;
  venues: Map<string, StoreVenue>;
  tables: Map<string, StoreTable>;
  reservations: Map<string, StoreReservation>;
  authorizations: Map<string, StoreAuth>;
  events: StoreEvent[];
  notifications: Map<string, StoreNotification>;
  openingEvents: Map<string, StoreOpeningEvent>; // key: `${venueId}::${eventKey}`
  holds: Map<string, StoreHold>;
  slotAlerts: StoreSlotAlert[];
}

const NOT_BOOKED = new Set(["CANCELLED", "NO_SHOW"]);

function createEmptyStore(): RehearsalStore {
  return {
    seq: 1,
    venues: new Map(),
    tables: new Map(),
    reservations: new Map(),
    authorizations: new Map(),
    events: [],
    notifications: new Map(),
    openingEvents: new Map(),
    holds: new Map(),
    slotAlerts: [],
  };
}

function cloneValue<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as unknown as T;
  if (value instanceof Map) {
    const out = new Map();
    for (const [k, v] of value.entries()) out.set(k, cloneValue(v));
    return out as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = cloneValue(v);
    return out as unknown as T;
  }
  return value;
}

function uniqueErr(target: string[]) {
  return Object.assign(new Error(`Unique constraint failed on ${target.join(",")}`), {
    code: "P2002",
    meta: { target },
  });
}

function matchesDateFilter(value: string, filter: unknown): boolean {
  if (filter === undefined) return true;
  if (typeof filter === "string") return value === filter;
  if (filter && typeof filter === "object") {
    const f = filter as { gte?: string; lte?: string };
    if (f.gte !== undefined && value < f.gte) return false;
    if (f.lte !== undefined && value > f.lte) return false;
  }
  return true;
}

function matchesTimestampDateFilter(value: Date, filter: unknown): boolean {
  if (filter === undefined) return true;
  if (filter instanceof Date) return value.getTime() === filter.getTime();
  if (filter && typeof filter === "object") {
    const f = filter as { gte?: Date; lte?: Date; gt?: Date; lt?: Date };
    if (f.gte && value.getTime() < f.gte.getTime()) return false;
    if (f.lte && value.getTime() > f.lte.getTime()) return false;
    if (f.gt && value.getTime() <= f.gt.getTime()) return false;
    if (f.lt && value.getTime() >= f.lt.getTime()) return false;
  }
  return true;
}

let store: RehearsalStore = createEmptyStore();
let txChain: Promise<unknown> = Promise.resolve();

function withSerializedLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = txChain.then(fn, fn);
  txChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function findNotificationForAuth(authId: string): StoreNotification | null {
  for (const notif of store.notifications.values()) {
    if (notif.authorizationId === authId) return notif;
  }
  return null;
}

function buildAuthWithRelations(auth: StoreAuth) {
  const res = store.reservations.get(auth.reservationId);
  const origTable = res ? store.tables.get(res.tableId) : undefined;
  const notif = findNotificationForAuth(auth.id);
  return {
    ...auth,
    reservation: res
      ? {
          ...res,
          deposit: res.hasDeposit ? { id: `dep-${res.id}` } : null,
          table: origTable ? { ...origTable } : null,
        }
      : null,
    notification: notif ? { ...notif, payload: cloneValue(notif.payload) } : null,
  };
}

function createDbClient() {
  const client = {
    venue: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const v = store.venues.get(where.id);
        return v ? { ...v } : null;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { timeUpgradeMode?: TimeUpgradeMode };
      }) => {
        const v = store.venues.get(where.id);
        if (!v) throw new Error(`Venue ${where.id} not found`);
        if (data.timeUpgradeMode) v.timeUpgradeMode = data.timeUpgradeMode;
        v.updatedAt = new Date(v.updatedAt.getTime() + 1000);
        return { ...v };
      },
    },
    table: {
      findMany: async ({ where }: { where: { venueId: string; isActive?: boolean } }) =>
        [...store.tables.values()]
          .filter(
            (t) =>
              t.venueId === where.venueId &&
              (where.isActive === undefined || t.isActive === where.isActive)
          )
          .map((t) => ({ ...t })),
    },
    reservation: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        for (const r of store.reservations.values()) {
          if (where.id && r.id !== where.id) continue;
          if (where.venueId && r.venueId !== where.venueId) continue;
          if (where.tableId && r.tableId !== where.tableId) continue;
          if (where.status && typeof where.status === "object") {
            const notIn = (where.status as { notIn?: string[] }).notIn;
            if (notIn && notIn.includes(r.status)) continue;
          }
          if (where.startTime && typeof where.startTime === "object") {
            const lt = (where.startTime as { lt?: Date }).lt;
            if (lt && !(r.startTime.getTime() < lt.getTime())) continue;
          }
          if (where.endTime && typeof where.endTime === "object") {
            const gt = (where.endTime as { gt?: Date }).gt;
            if (gt && !(r.endTime.getTime() > gt.getTime())) continue;
          }
          return { ...r };
        }
        return null;
      },
      findMany: async ({ where }: { where: { venueId: string; date?: unknown } }) =>
        [...store.reservations.values()]
          .filter(
            (r) => r.venueId === where.venueId && matchesTimestampDateFilter(r.date, where.date)
          )
          .map((r) => ({ ...r })),
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: { startTime?: Date; endTime?: Date; tableId?: string };
      }) => {
        let count = 0;
        for (const r of store.reservations.values()) {
          if (where.id && r.id !== where.id) continue;
          if (where.venueId && r.venueId !== where.venueId) continue;
          if (where.status && r.status !== where.status) continue;
          if (
            where.updatedAt instanceof Date &&
            r.updatedAt.getTime() !== where.updatedAt.getTime()
          ) {
            continue;
          }
          if (
            where.startTime instanceof Date &&
            r.startTime.getTime() !== where.startTime.getTime()
          ) {
            continue;
          }
          if (where.endTime instanceof Date && r.endTime.getTime() !== where.endTime.getTime()) {
            continue;
          }
          if (where.partySize !== undefined && r.partySize !== where.partySize) continue;
          if (where.tableId && r.tableId !== where.tableId) continue;
          if (data.startTime) r.startTime = data.startTime;
          if (data.endTime) r.endTime = data.endTime;
          if (data.tableId) r.tableId = data.tableId;
          r.updatedAt = new Date(r.updatedAt.getTime() + 1000);
          count += 1;
        }
        return { count };
      },
    },
    reservationHold: {
      findFirst: async ({
        where,
      }: {
        where: { id?: string; venueId: string; expiresAt?: unknown };
      }) => {
        for (const h of store.holds.values()) {
          if (where.id && h.id !== where.id) continue;
          if (h.venueId !== where.venueId) continue;
          if (!matchesTimestampDateFilter(h.expiresAt, where.expiresAt)) continue;
          return { ...h };
        }
        return null;
      },
    },
    reservationEvent: {
      create: async ({
        data,
      }: {
        data: {
          reservationId: string;
          venueId: string;
          kind: string;
          actorType: string;
          actorId?: string | null;
          fromState?: unknown;
          toState?: unknown;
        };
      }) => {
        const event: StoreEvent = {
          id: `ev-${store.seq++}`,
          venueId: data.venueId,
          reservationId: data.reservationId,
          kind: data.kind,
          actorType: data.actorType,
          actorId: data.actorId ?? null,
          fromState: cloneValue(data.fromState ?? null),
          toState: cloneValue(data.toState ?? null),
          createdAt: new Date(BASE_NOW.getTime() + store.seq),
        };
        store.events.push(event);
        return { ...event };
      },
      findMany: async ({
        where,
      }: {
        where: {
          venueId: string;
          reservationId?: { in?: string[] };
          kind?: string;
          actorType?: string;
          actorId?: string;
        };
      }) =>
        store.events
          .filter((e) => {
            if (e.venueId !== where.venueId) return false;
            if (where.reservationId?.in && !where.reservationId.in.includes(e.reservationId)) {
              return false;
            }
            if (where.kind && e.kind !== where.kind) return false;
            if (where.actorType && e.actorType !== where.actorType) return false;
            if (where.actorId && e.actorId !== where.actorId) return false;
            return true;
          })
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    },
    reservationTimeUpgradeAuthorization: {
      count: async ({ where }: { where: { venueId: string; status?: AuthStatus } }) =>
        [...store.authorizations.values()].filter(
          (a) => a.venueId === where.venueId && (!where.status || a.status === where.status)
        ).length,
      findFirst: async ({ where }: { where: { id?: string; venueId: string } }) => {
        for (const a of store.authorizations.values()) {
          if (where.id && a.id !== where.id) continue;
          if (a.venueId !== where.venueId) continue;
          return buildAuthWithRelations(a);
        }
        return null;
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        [...store.authorizations.values()]
          .filter((a) => {
            if (a.venueId !== where.venueId) return false;
            if (where.status && a.status !== where.status) return false;
            if (where.reservationId && a.reservationId !== where.reservationId) return false;
            if (where.serviceDate && !matchesDateFilter(a.serviceDate, where.serviceDate)) {
              return false;
            }
            if (
              where.targetStartTime instanceof Date &&
              a.targetStartTime.getTime() !== where.targetStartTime.getTime()
            ) {
              return false;
            }
            if (where.notification && typeof where.notification === "object") {
              const wantedStatus = (where.notification as { status?: NotifStatus }).status;
              const notif = findNotificationForAuth(a.id);
              if (!notif || (wantedStatus && notif.status !== wantedStatus)) return false;
            }
            return true;
          })
          .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.id.localeCompare(a.id))
          .map((a) => buildAuthWithRelations(a)),
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: {
          status?: AuthStatus;
          consumedAt?: Date;
          expiredAt?: Date;
          expiredReason?: string;
          version?: { increment: number };
        };
      }) => {
        let count = 0;
        for (const a of store.authorizations.values()) {
          if (where.id && a.id !== where.id) continue;
          if (where.venueId && a.venueId !== where.venueId) continue;
          if (where.reservationId && a.reservationId !== where.reservationId) continue;
          if (where.status && a.status !== where.status) continue;
          if (where.version !== undefined && a.version !== where.version) continue;
          if (!matchesTimestampDateFilter(a.expiresAt, where.expiresAt)) continue;
          if (data.status) a.status = data.status;
          if (data.consumedAt) a.consumedAt = data.consumedAt;
          if (data.expiredAt) a.expiredAt = data.expiredAt;
          if (data.expiredReason) a.expiredReason = data.expiredReason;
          if (data.version?.increment) a.version += data.version.increment;
          a.updatedAt = new Date(a.updatedAt.getTime() + 1000);
          count += 1;
        }
        return { count };
      },
    },
    reservationTimeUpgradeNotification: {
      count: async ({
        where,
      }: {
        where: { venueId: string; status?: NotifStatus | { in?: NotifStatus[] } };
      }) =>
        [...store.notifications.values()].filter((n) => {
          if (n.venueId !== where.venueId) return false;
          if (!where.status) return true;
          if (typeof where.status === "string") return n.status === where.status;
          return where.status.in ? where.status.in.includes(n.status) : true;
        }).length,
      findMany: async ({
        where,
      }: {
        where: {
          venueId: string;
          status?: NotifStatus;
          authorization?: { serviceDate?: unknown };
          reservation?: { status: { in: string[] } };
        };
      }) =>
        [...store.notifications.values()]
          .filter((n) => {
            if (n.venueId !== where.venueId) return false;
            if (where.status && n.status !== where.status) return false;
            const booking = store.reservations.get(n.reservationId)!;
            if (where.reservation && !where.reservation.status.in.includes(booking.status)) {
              return false;
            }
            const auth = store.authorizations.get(n.authorizationId);
            if (!auth) return false;
            if (where.authorization?.serviceDate) {
              return matchesDateFilter(auth.serviceDate, where.authorization.serviceDate);
            }
            return true;
          })
          .map((n) => {
            const auth = store.authorizations.get(n.authorizationId)!;
            return {
              ...n,
              authorization: { serviceDate: auth.serviceDate },
            };
          }),
      create: async ({
        data,
      }: {
        data: {
          venueId: string;
          reservationId: string;
          authorizationId: string;
          openingEventKey: string;
          kind: string;
          status: NotifStatus;
          idempotencyKey: string;
          payload: Record<string, unknown>;
        };
      }) => {
        for (const existing of store.notifications.values()) {
          if (existing.idempotencyKey === data.idempotencyKey) {
            throw uniqueErr(["idempotency_key"]);
          }
          if (existing.authorizationId === data.authorizationId) {
            throw uniqueErr(["authorization_id"]);
          }
        }
        const row: StoreNotification = {
          id: `notif-${store.seq++}`,
          ...data,
          payload: cloneValue(data.payload),
          attempts: 0,
          lastError: null,
          sentAt: null,
          updatedAt: new Date(BASE_NOW.getTime() + store.seq),
        };
        store.notifications.set(row.id, row);
        return { ...row };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: {
          status?: NotifStatus;
          attempts?: number;
          lastError?: string | null;
          sentAt?: Date | null;
          payload?: Record<string, unknown>;
        };
      }) => {
        const row = store.notifications.get(where.id);
        if (!row) throw new Error(`Notification ${where.id} not found`);
        if (data.status) row.status = data.status;
        if (data.attempts !== undefined) row.attempts = data.attempts;
        if (data.lastError !== undefined) row.lastError = data.lastError;
        if (data.sentAt !== undefined) row.sentAt = data.sentAt;
        if (data.payload) row.payload = cloneValue(data.payload);
        row.updatedAt = new Date(row.updatedAt.getTime() + 1000);
        return { ...row, payload: cloneValue(row.payload) };
      },
    },
    reservationTimeUpgradeOpeningEvent: {
      findUnique: async ({
        where,
      }: {
        where: { venueId_eventKey: { venueId: string; eventKey: string } };
      }) => {
        const found = store.openingEvents.get(
          `${where.venueId_eventKey.venueId}::${where.venueId_eventKey.eventKey}`
        );
        return found ? { ...found } : null;
      },
      findMany: async ({ where }: { where: { venueId: string; serviceDate?: unknown } }) =>
        [...store.openingEvents.values()]
          .filter(
            (e) =>
              e.venueId === where.venueId && matchesDateFilter(e.serviceDate, where.serviceDate)
          )
          .map((e) => ({ ...e })),
      create: async ({ data }: { data: Omit<StoreOpeningEvent, "id"> }) => {
        const mapKey = `${data.venueId}::${data.eventKey}`;
        if (store.openingEvents.has(mapKey)) {
          throw uniqueErr(["reservation_time_upgrade_opening_events", "event_key"]);
        }
        const row: StoreOpeningEvent = { id: `oe-${store.seq++}`, ...data };
        store.openingEvents.set(mapKey, row);
        return { ...row };
      },
    },
    slotAlert: {
      findMany: async ({ where }: { where: { venueId: string; date?: unknown } }) =>
        store.slotAlerts
          .filter((a) => a.venueId === where.venueId && matchesDateFilter(a.date, where.date))
          .map((a) => ({ ...a })),
    },
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?");
      if (sql.includes('FROM "venues"')) {
        const venueId = values[0] as string;
        const v = store.venues.get(venueId);
        return v ? [{ ...v }] : [];
      }
      if (sql.includes('FROM "tables"')) {
        const tableId = values[0] as string;
        const t = store.tables.get(tableId);
        return t ? [{ ...t }] : [];
      }
      if (sql.includes('FROM "reservations"')) {
        const resId = values[0] as string;
        const venueId = values[1] as string;
        const r = store.reservations.get(resId);
        return r && r.venueId === venueId ? [{ ...r }] : [];
      }
      if (sql.includes('FROM "reservation_time_upgrade_authorizations"')) {
        const authId = values[0] as string;
        const venueId = values[1] as string;
        const a = store.authorizations.get(authId);
        return a && a.venueId === venueId ? [{ ...a }] : [];
      }
      if (sql.includes('FROM "deposits"')) {
        const resId = values[0] as string;
        const r = store.reservations.get(resId);
        return r?.hasDeposit ? [{ id: `dep-${resId}` }] : [];
      }
      throw new Error(`Unhandled $queryRaw in rehearsal store: ${sql}`);
    },
  };
  return client;
}

const dbHolder = vi.hoisted(() => ({
  current: null as unknown as ReturnType<typeof createDbClient>,
}));
const dbClient = createDbClient();
dbHolder.current = dbClient;

vi.mock("./database.js", () => ({
  get prisma() {
    return dbHolder.current;
  },
}));

// Its own tests cover how the hours decide this; here each test says which night is running.
const serviceDay = vi.hoisted(() => ({ current: "" }));
vi.mock("./current-service-day.js", () => ({
  currentServiceDay: async () => serviceDay.current,
}));

vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: async (
    _client: unknown,
    _venueId: unknown,
    work: (tx: typeof dbClient) => Promise<unknown>
  ) =>
    withSerializedLock(async () => {
      const snapshot = cloneValue(store);
      try {
        return await work(dbClient);
      } catch (err) {
        store = snapshot;
        throw err;
      }
    }),
}));

vi.mock("./book-slot.js", () => ({
  bookSlot: async (input: {
    tableId: string;
    venueId: string;
    window: { startTime: Date; endTime: Date };
    excludeReservationId?: string;
    guard?: (tx: typeof dbClient) => Promise<{ code: string; message: string } | undefined>;
    write: (tx: typeof dbClient) => Promise<unknown>;
  }) =>
    withSerializedLock(async () => {
      const snapshot = cloneValue(store);
      try {
        if (input.guard) {
          const reject = await input.guard(dbClient);
          if (reject) {
            store = snapshot;
            return { ok: false, error: reject };
          }
        }
        // Check target-table reservation overlap inside the serialized lock.
        for (const r of store.reservations.values()) {
          if (r.id === input.excludeReservationId) continue;
          if (r.venueId !== input.venueId || r.tableId !== input.tableId) continue;
          if (NOT_BOOKED.has(r.status)) continue;
          if (
            r.startTime.getTime() < input.window.endTime.getTime() &&
            r.endTime.getTime() > input.window.startTime.getTime()
          ) {
            store = snapshot;
            return {
              ok: false,
              error: { code: "CONFLICT", message: "Table is already booked for this window" },
            };
          }
        }
        // Check active holds on target table.
        for (const h of store.holds.values()) {
          if (h.venueId !== input.venueId || h.tableId !== input.tableId) continue;
          if (h.expiresAt.getTime() <= BASE_NOW.getTime()) continue;
          if (
            h.startTime.getTime() < input.window.endTime.getTime() &&
            h.endTime.getTime() > input.window.startTime.getTime()
          ) {
            store = snapshot;
            return {
              ok: false,
              error: { code: "CONFLICT", message: "Table has an active hold for this window" },
            };
          }
        }
        const value = await input.write(dbClient);
        return { ok: true, value };
      } catch (err) {
        store = snapshot;
        throw err;
      }
    }),
}));

vi.mock("./availability-snapshot.js", () => ({
  loadAvailabilitySnapshot: vi.fn(async () => ({ snapshotV2: {} })),
}));

vi.mock("@mbe/availability", async () => {
  const actual = await vi.importActual<typeof AvailabilityModule>("@mbe/availability");
  return {
    ...actual,
    runPipeline: vi.fn(() => ({ outcome: "available", steps: [] })),
    runPipelineV2: vi.fn(() => ({ outcome: "available", steps: [] })),
    turnMinutesAtV2: vi.fn(() => 90),
  };
});

import {
  evaluateTimeUpgradeOpening,
  setTimeUpgradeChannelAvailability,
  type VacatedUpgradeSlot,
} from "./time-upgrade-matcher.js";
import {
  deliverTimeUpgradeNotice,
  type TimeUpgradeNoticeDeps,
  type TimeUpgradeNoticeRecord,
} from "./time-upgrade-notifications.js";
import { venueTimeUpgradeService } from "./venue-time-upgrade.js";

// ---------------------------------------------------------------------------
// Shared fixture helpers — America/New_York in July is EDT (UTC-4):
//   7:00 PM EDT = 2026-07-10T23:00:00.000Z
//   8:30 PM EDT = 2026-07-11T00:30:00.000Z
//  10:00 PM EDT = 2026-07-11T02:00:00.000Z
// ---------------------------------------------------------------------------

const VENUE_ID = "venue-pilot-1";
const SERVICE_DATE = "2026-07-10";
const BASE_NOW = new Date("2026-07-10T18:00:00.000Z"); // 2:00 PM EDT
const SLOT_7PM_START = new Date("2026-07-10T23:00:00.000Z");
const SLOT_7PM_END = new Date("2026-07-11T00:30:00.000Z");
const SLOT_830PM_START = new Date("2026-07-11T00:30:00.000Z");
const SLOT_830PM_END = new Date("2026-07-11T02:00:00.000Z");
const AUTH_EXPIRES_AT = new Date("2026-07-10T22:00:00.000Z"); // 6:00 PM EDT

function seedBaseVenue(overrides: Partial<StoreVenue> = {}) {
  store.venues.set(VENUE_ID, {
    id: VENUE_ID,
    name: "Pilot Bistro",
    timeUpgradeMode: "ACTIVE",
    hostEmergencyClose: false,
    ianaTimezone: "America/New_York",
    settings: null,
    updatedAt: new Date("2026-07-10T12:00:00.000Z"),
    ...overrides,
  });
  store.tables.set("tbl-early", {
    id: "tbl-early",
    venueId: VENUE_ID,
    isActive: true,
    capacity: 2,
    minCovers: 1,
    maxCovers: 2,
    priority: 10,
    features: [],
    upgradeFeeCents: null,
    minimumSpendCents: null,
  });
  store.tables.set("tbl-late", {
    id: "tbl-late",
    venueId: VENUE_ID,
    isActive: true,
    capacity: 2,
    minCovers: 1,
    maxCovers: 2,
    priority: 10,
    features: [],
    upgradeFeeCents: null,
    minimumSpendCents: null,
  });
}

function seedReservation(overrides: Partial<StoreReservation> & { id: string; tableId: string }) {
  const res: StoreReservation = {
    venueId: VENUE_ID,
    status: "CONFIRMED",
    date: new Date(`${SERVICE_DATE}T00:00:00.000Z`),
    startTime: SLOT_830PM_START,
    endTime: SLOT_830PM_END,
    partySize: 2,
    combinationId: null,
    eventId: null,
    experience: null,
    preferredSectionId: null,
    seatingPreference: null,
    overrideReason: null,
    overrideLimits: [],
    memberWindow: false,
    guestName: "Guest",
    guestEmail: `${overrides.id}@example.com`,
    guestPhone: null,
    communicationPreference: "email_only",
    originHost: null,
    source: "online",
    hasDeposit: false,
    createdAt: new Date("2026-07-09T12:00:00.000Z"),
    updatedAt: new Date("2026-07-09T12:00:00.000Z"),
    ...overrides,
  };
  store.reservations.set(res.id, res);
  return res;
}

function seedAuthorization(overrides: Partial<StoreAuth> & { id: string; reservationId: string }) {
  const res = store.reservations.get(overrides.reservationId);
  const auth: StoreAuth = {
    venueId: VENUE_ID,
    status: "ACTIVE",
    explicitOptIn: true,
    serviceDate: SERVICE_DATE,
    originalStartTime: res?.startTime ?? SLOT_830PM_START,
    originalEndTime: res?.endTime ?? SLOT_830PM_END,
    targetStartTime: SLOT_7PM_START,
    targetEndTime: SLOT_7PM_END,
    targetLocalTime: "19:00",
    ianaTimezone: "America/New_York",
    partySize: res?.partySize ?? 2,
    durationMinutes: 90,
    version: 1,
    authorizedAt: new Date("2026-07-10T14:00:00.000Z"),
    expiresAt: AUTH_EXPIRES_AT,
    withdrawnAt: null,
    withdrawalReason: null,
    expiredAt: null,
    expiredReason: null,
    consumedAt: null,
    updatedAt: new Date("2026-07-10T14:00:00.000Z"),
    ...overrides,
  };
  store.authorizations.set(auth.id, auth);
  return auth;
}

function createNoticeDeps(overrides: Partial<TimeUpgradeNoticeDeps> = {}) {
  const sendEmail = vi.fn().mockResolvedValue({ providerMessageId: "re_pilot_1" });
  const sendSms = vi.fn().mockResolvedValue({ providerMessageId: "SM_pilot_1" });
  const jobs = {
    schedule: vi.fn().mockResolvedValue("job-1"),
    cancel: vi.fn().mockResolvedValue(true),
  };

  const deps: TimeUpgradeNoticeDeps = {
    load: async (notificationId, venueId): Promise<TimeUpgradeNoticeRecord | null> => {
      const n = store.notifications.get(notificationId);
      if (!n || n.venueId !== venueId) return null;
      const r = store.reservations.get(n.reservationId);
      const v = store.venues.get(n.venueId);
      return {
        id: n.id,
        venueId: n.venueId,
        reservationId: n.reservationId,
        authorizationId: n.authorizationId,
        status: n.status,
        idempotencyKey: n.idempotencyKey,
        attempts: n.attempts,
        lastError: n.lastError,
        sentAt: n.sentAt,
        payload: cloneValue(n.payload),
        reservation: r
          ? {
              id: r.id,
              venueId: r.venueId,
              status: r.status,
              date: r.date,
              startTime: r.startTime,
              endTime: r.endTime,
              tableId: r.tableId,
              partySize: r.partySize,
              guestName: r.guestName,
              guestEmail: r.guestEmail,
              guestPhone: r.guestPhone,
              communicationPreference: r.communicationPreference,
              originHost: r.originHost,
              locale: "en-US",
              updatedAt: r.updatedAt,
            }
          : null,
        venue: v ? { id: v.id, name: v.name, ianaTimezone: v.ianaTimezone } : null,
      };
    },
    claim: async (notificationId, venueId) => {
      const n = store.notifications.get(notificationId);
      if (!n || n.venueId !== venueId) return false;
      if (n.status === "SENT" || n.status === "CANCELLED") return false;
      n.status = "PROCESSING";
      return true;
    },
    save: async (notificationId, venueId, data) => {
      const n = store.notifications.get(notificationId);
      if (!n || n.venueId !== venueId) throw new Error("notification not found");
      n.status = data.status;
      if (data.attempts !== undefined) n.attempts = data.attempts;
      n.lastError = data.lastError;
      if (data.sentAt !== undefined) n.sentAt = data.sentAt;
      n.payload = cloneValue(data.payload as Record<string, unknown>);
      n.updatedAt = new Date(n.updatedAt.getTime() + 1000);
    },
    sendEmail,
    sendSms,
    emailEnabled: true,
    smsEnabled: false,
    generateManageToken: () => "manage-tok-pilot",
    manageBaseUrl: () => "https://hospitality.example.com",
    jobs,
    now: () => BASE_NOW,
    logger: { warn: vi.fn() },
    ...overrides,
  };

  return { deps, sendEmail, sendSms, jobs };
}

function assertNoDoubleAssignments() {
  const active = [...store.reservations.values()].filter((r) => !NOT_BOOKED.has(r.status));
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i]!;
      const b = active[j]!;
      if (a.venueId !== b.venueId || a.tableId !== b.tableId) continue;
      const overlaps =
        a.startTime.getTime() < b.endTime.getTime() && a.endTime.getTime() > b.startTime.getTime();
      expect(overlaps, `double assignment between ${a.id} and ${b.id} on ${a.tableId}`).toBe(false);
    }
  }
}

function collectObjectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectObjectKeys(item, keys);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      keys.add(k);
      collectObjectKeys(v, keys);
    }
  }
  return keys;
}

function assertNoPiiKeys(value: unknown) {
  const keys = collectObjectKeys(value);
  for (const forbidden of ["guestName", "guestEmail", "guestPhone", "email", "phone", "notes"]) {
    expect(keys.has(forbidden), `unexpected PII key "${forbidden}"`).toBe(false);
  }
  const serialized = JSON.stringify(value);
  expect(serialized).not.toContain("@example.com");
}

// ---------------------------------------------------------------------------
// Rehearsal Scenarios (#13125)
// ---------------------------------------------------------------------------

describe("Reservation time upgrades — end-to-end pilot rehearsal (#13125)", () => {
  beforeEach(() => {
    serviceDay.current = SERVICE_DATE;
    store = createEmptyStore();
    txChain = Promise.resolve();
    setTimeUpgradeChannelAvailability({ emailEnabled: true, smsEnabled: false });
    seedBaseVenue();
  });

  it("1. primary scenario: 8:30 PM confirmed + 7:00 PM approved -> cancel -> single move -> notice -> host view -> 8:30 PM refilled & completed", async () => {
    // 7:00 PM holder (later cancelled)
    const cancelledRes = seedReservation({
      id: "res-7pm-cancelled",
      tableId: "tbl-early",
      startTime: SLOT_7PM_START,
      endTime: SLOT_7PM_END,
      status: "CANCELLED",
    });

    // 8:30 PM holder with explicit approval to move to 7:00 PM
    seedReservation({
      id: "res-830pm-guest-a",
      tableId: "tbl-late",
      guestName: "Guest A",
      guestEmail: "guesta@example.com",
    });
    const authA = seedAuthorization({
      id: "auth-a",
      reservationId: "res-830pm-guest-a",
    });

    const vacatedSlots: VacatedUpgradeSlot[] = [];

    // 7:00 PM cancellation fires opening event
    const moveResult = await evaluateTimeUpgradeOpening({
      eventKey: `cancel:${cancelledRes.id}`,
      venueId: VENUE_ID,
      source: "cancellation",
      serviceDate: SERVICE_DATE,
      slotStartTime: SLOT_7PM_START,
      slotEndTime: SLOT_7PM_END,
      tableId: "tbl-early",
      sourceReservationId: cancelledRes.id,
      occurredAt: BASE_NOW,
      now: BASE_NOW,
      onVacatedSlot: async (slot) => {
        vacatedSlots.push(slot);
      },
    });

    // Exactly one move executed
    expect(moveResult.outcome).toBe("moved");
    expect(moveResult.moved).toBe(true);
    expect(moveResult.matchedReservationId).toBe("res-830pm-guest-a");
    expect(moveResult.matchedAuthorizationId).toBe(authA.id);
    expect(moveResult.targetTableId).toBe("tbl-early");
    expect(moveResult.matchedNotificationId).toBeDefined();

    // Reservation identity & partySize preserved; moved cleanly to 7:00 PM tbl-early
    const movedGuestA = store.reservations.get("res-830pm-guest-a")!;
    expect(movedGuestA.tableId).toBe("tbl-early");
    expect(movedGuestA.startTime.toISOString()).toBe(SLOT_7PM_START.toISOString());
    expect(movedGuestA.endTime.toISOString()).toBe(SLOT_7PM_END.toISOString());
    expect(movedGuestA.partySize).toBe(2);
    expect(movedGuestA.status).toBe("CONFIRMED");

    // Authorization consumed exactly once
    expect(store.authorizations.get(authA.id)!.status).toBe("CONSUMED");

    // Audit event recorded with system:time-upgrade actor
    expect(store.events).toHaveLength(1);
    expect(store.events[0]).toMatchObject({
      reservationId: "res-830pm-guest-a",
      kind: "moved",
      actorType: "system",
      actorId: "time-upgrade",
    });

    // Vacated 8:30 PM slot handed off to SlotAlert/TimeWaitlist hook
    expect(vacatedSlots).toEqual([
      {
        venueId: VENUE_ID,
        date: SERVICE_DATE,
        startTime: SLOT_830PM_START.toISOString(),
        tableId: "tbl-late",
        partySize: 2,
      },
    ]);

    // Replaying the same cancellation event is strictly idempotent
    const replayResult = await evaluateTimeUpgradeOpening({
      eventKey: `cancel:${cancelledRes.id}`,
      venueId: VENUE_ID,
      source: "cancellation",
      serviceDate: SERVICE_DATE,
      slotStartTime: SLOT_7PM_START,
      slotEndTime: SLOT_7PM_END,
      tableId: "tbl-early",
      sourceReservationId: cancelledRes.id,
      occurredAt: BASE_NOW,
      now: BASE_NOW,
    });
    expect(replayResult.outcome).toBe("duplicate");
    expect(replayResult.moved).toBe(false);
    expect(store.events).toHaveLength(1);
    expect(store.notifications.size).toBe(1);

    // Post-commit guest notice dispatched with DST-safe times and provider evidence
    const { deps, sendEmail, jobs } = createNoticeDeps();
    const delivery = await deliverTimeUpgradeNotice(
      { notificationId: moveResult.matchedNotificationId!, venueId: VENUE_ID },
      deps,
      { isFinalAttempt: true }
    );
    expect(delivery).toEqual({ outcome: "sent", deliveredChannels: ["email"] });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]![0].subject).toContain("Updated time: Pilot Bistro");
    expect(sendEmail.mock.calls[0]![0].html).toContain("8:30 PM EDT");
    expect(sendEmail.mock.calls[0]![0].html).toContain("7:00 PM EDT");
    expect(sendEmail.mock.calls[0]![0].ical).toContain("METHOD:REQUEST");
    expect(jobs.cancel).toHaveBeenCalled();

    // Host-stand live view surfaces the move with consistent state & SENT notice
    const changes = await venueTimeUpgradeService.listChanges({
      venueId: VENUE_ID,
      date: SERVICE_DATE,
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      authorizationId: authA.id,
      reservationId: "res-830pm-guest-a",
      status: "CONSUMED",
      reason: "time_upgrade_moved",
      originalTableId: "tbl-late",
      currentTableId: "tbl-early",
      consistent: true,
      notification: {
        status: "SENT",
        deliveredChannels: ["email"],
      },
    });
    assertNoPiiKeys(changes);

    // Reopened 8:30 PM slot on tbl-late is booked after consumedAt and completed
    seedReservation({
      id: "res-830pm-refill",
      tableId: "tbl-late",
      startTime: SLOT_830PM_START,
      endTime: SLOT_830PM_END,
      partySize: 2,
      status: "COMPLETED",
      source: "waitlist_backfill",
      createdAt: new Date(BASE_NOW.getTime() + 60_000),
    });
    store.slotAlerts.push({
      id: "sa-1",
      venueId: VENUE_ID,
      date: SERVICE_DATE,
      status: "CLAIMED",
      notifiedAt: new Date(BASE_NOW.getTime() + 10_000),
    });
    movedGuestA.status = "COMPLETED";

    assertNoDoubleAssignments();

    // Disjoint pilot report accounts for upgrade (2) + subsequent refill (2) = 4 covers
    const report = await venueTimeUpgradeService.getReport({
      venueId: VENUE_ID,
      from: SERVICE_DATE,
      to: SERVICE_DATE,
    });
    expect(report).not.toBeNull();
    expect(report!.preferredTimeMatches.moved).toBe(1);
    expect(report!.directFills).toBe(0);
    expect(report!.subsequentReservations).toBe(1);
    expect(report!.futureRequestOffers).toBe(1);
    expect(report!.futureRequestClaims).toBe(1);
    expect(report!.futureRequestCompletedCovers).toBe(2);
    expect(report!.completedCovers).toEqual({
      total: 4,
      upgraded: 2,
      direct: 0,
      subsequent: 2,
    });
    expect(report!.notifications.sent).toBe(1);
    assertNoPiiKeys(report);
  });

  it("2. direct 7:00 PM fill control: direct booking occupying 7:00 PM prevents upgrade and stays accounted distinctly", async () => {
    // Direct booking already occupies the 7:00 PM slot
    seedReservation({
      id: "res-7pm-direct-fill",
      tableId: "tbl-early",
      startTime: SLOT_7PM_START,
      endTime: SLOT_7PM_END,
      partySize: 2,
      status: "COMPLETED",
      source: "online",
      createdAt: new Date("2026-07-10T17:59:00.000Z"),
    });

    // Guest A waits at 8:30 PM with active upgrade request for 7:00 PM
    seedReservation({
      id: "res-830pm-guest-a",
      tableId: "tbl-late",
      status: "COMPLETED",
    });
    seedAuthorization({
      id: "auth-a",
      reservationId: "res-830pm-guest-a",
    });

    // Stale opening referencing the now-direct-filled reservation
    const staleResult = await evaluateTimeUpgradeOpening({
      eventKey: "cancel:res-7pm-direct-fill",
      venueId: VENUE_ID,
      source: "cancellation",
      serviceDate: SERVICE_DATE,
      slotStartTime: SLOT_7PM_START,
      slotEndTime: SLOT_7PM_END,
      tableId: "tbl-early",
      sourceReservationId: "res-7pm-direct-fill",
      occurredAt: BASE_NOW,
      now: BASE_NOW,
    });

    expect(staleResult.moved).toBe(false);
    expect(staleResult.outcome).toBe("stale");
    expect(store.reservations.get("res-830pm-guest-a")!.startTime.toISOString()).toBe(
      SLOT_830PM_START.toISOString()
    );
    expect(store.authorizations.get("auth-a")!.status).toBe("ACTIVE");
    expect(store.notifications.size).toBe(0);

    assertNoDoubleAssignments();

    const report = await venueTimeUpgradeService.getReport({
      venueId: VENUE_ID,
      from: SERVICE_DATE,
      to: SERVICE_DATE,
    });
    expect(report!.preferredTimeMatches.moved).toBe(0);
    expect(report!.preferredTimeMatches.stale).toBe(1);
    expect(report!.subsequentReservations).toBe(0);
    expect(report!.directFills).toBe(2);
    expect(report!.completedCovers).toEqual({
      total: 4,
      upgraded: 0,
      direct: 4,
      subsequent: 0,
    });
  });

  it("3. unfilled 8:30 PM slot: vacated original slot stays cleanly open with no orphan holds", async () => {
    seedReservation({
      id: "res-7pm-cancelled",
      tableId: "tbl-early",
      startTime: SLOT_7PM_START,
      endTime: SLOT_7PM_END,
      status: "CANCELLED",
    });
    seedReservation({
      id: "res-830pm-guest-a",
      tableId: "tbl-late",
    });
    seedAuthorization({
      id: "auth-a",
      reservationId: "res-830pm-guest-a",
    });

    const moveResult = await evaluateTimeUpgradeOpening({
      eventKey: "cancel:res-7pm-cancelled",
      venueId: VENUE_ID,
      source: "cancellation",
      serviceDate: SERVICE_DATE,
      slotStartTime: SLOT_7PM_START,
      slotEndTime: SLOT_7PM_END,
      tableId: "tbl-early",
      sourceReservationId: "res-7pm-cancelled",
      occurredAt: BASE_NOW,
      now: BASE_NOW,
    });
    expect(moveResult.outcome).toBe("moved");

    store.reservations.get("res-830pm-guest-a")!.status = "COMPLETED";

    // No reservation or hold remains on tbl-late at 8:30 PM
    const lateSlotOccupants = [...store.reservations.values()].filter(
      (r) => r.tableId === "tbl-late" && !NOT_BOOKED.has(r.status)
    );
    expect(lateSlotOccupants).toHaveLength(0);
    expect(store.holds.size).toBe(0);

    const report = await venueTimeUpgradeService.getReport({
      venueId: VENUE_ID,
      from: SERVICE_DATE,
      to: SERVICE_DATE,
    });
    expect(report!.preferredTimeMatches.moved).toBe(1);
    expect(report!.subsequentReservations).toBe(0);
    expect(report!.directFills).toBe(0);
    expect(report!.completedCovers).toEqual({
      total: 2,
      upgraded: 2,
      direct: 0,
      subsequent: 0,
    });
  });

  it("4. no-consent path: unapproved reservation and explicit_opt_in=false are never moved automatically", async () => {
    seedReservation({
      id: "res-7pm-cancelled",
      tableId: "tbl-early",
      startTime: SLOT_7PM_START,
      endTime: SLOT_7PM_END,
      status: "CANCELLED",
    });

    // Guest with no authorization row at all
    seedReservation({
      id: "res-830pm-no-auth",
      tableId: "tbl-late",
    });

    // Guest with an authorization row lacking explicit opt-in (defense-in-depth beyond DB CHECK)
    store.tables.set("tbl-late-2", {
      ...store.tables.get("tbl-late")!,
      id: "tbl-late-2",
    });
    seedReservation({
      id: "res-830pm-unopted",
      tableId: "tbl-late-2",
    });
    seedAuthorization({
      id: "auth-unopted",
      reservationId: "res-830pm-unopted",
      explicitOptIn: false,
    });

    const result = await evaluateTimeUpgradeOpening({
      eventKey: "cancel:res-7pm-cancelled",
      venueId: VENUE_ID,
      source: "cancellation",
      serviceDate: SERVICE_DATE,
      slotStartTime: SLOT_7PM_START,
      slotEndTime: SLOT_7PM_END,
      tableId: "tbl-early",
      sourceReservationId: "res-7pm-cancelled",
      occurredAt: BASE_NOW,
      now: BASE_NOW,
    });

    expect(result.moved).toBe(false);
    expect(result.outcome).toBe("no_match");
    expect(store.reservations.get("res-830pm-no-auth")!.startTime.toISOString()).toBe(
      SLOT_830PM_START.toISOString()
    );
    expect(store.reservations.get("res-830pm-unopted")!.startTime.toISOString()).toBe(
      SLOT_830PM_START.toISOString()
    );
    expect(store.events).toHaveLength(0);
    expect(store.notifications.size).toBe(0);
  });

  it("5. mid-pilot pause & failed notice follow-up: kill-switch blocks new moves while keeping committed moves intact", async () => {
    // Move #1 commits while ACTIVE
    seedReservation({
      id: "res-7pm-cancelled-1",
      tableId: "tbl-early",
      startTime: SLOT_7PM_START,
      endTime: SLOT_7PM_END,
      status: "CANCELLED",
    });
    seedReservation({
      id: "res-830pm-committed",
      tableId: "tbl-late",
    });
    const auth1 = seedAuthorization({
      id: "auth-committed",
      reservationId: "res-830pm-committed",
    });

    const firstMove = await evaluateTimeUpgradeOpening({
      eventKey: "cancel:res-7pm-cancelled-1",
      venueId: VENUE_ID,
      source: "cancellation",
      serviceDate: SERVICE_DATE,
      slotStartTime: SLOT_7PM_START,
      slotEndTime: SLOT_7PM_END,
      tableId: "tbl-early",
      sourceReservationId: "res-7pm-cancelled-1",
      occurredAt: BASE_NOW,
      now: BASE_NOW,
    });
    expect(firstMove.outcome).toBe("moved");

    // Simulate provider failure on Move #1 notice: move must NOT roll back
    const { deps: failingDeps } = createNoticeDeps({
      sendEmail: vi.fn().mockRejectedValue(new Error("Resend 503 outage")),
    });
    const failedDelivery = await deliverTimeUpgradeNotice(
      { notificationId: firstMove.matchedNotificationId!, venueId: VENUE_ID },
      failingDeps,
      { isFinalAttempt: true }
    );
    expect(failedDelivery.outcome).toBe("failed");
    expect(store.reservations.get("res-830pm-committed")!.startTime.toISOString()).toBe(
      SLOT_7PM_START.toISOString()
    );

    // Host without emergency close flag cannot pause
    const hostDenied = await venueTimeUpgradeService.setMode({
      venueId: VENUE_ID,
      timeUpgradeMode: "DISABLED",
      canManage: false,
      isAdmin: false,
    });
    expect(hostDenied).toMatchObject({ ok: false, status: 403 });

    // Manager pauses the venue mid-pilot
    const paused = await venueTimeUpgradeService.setMode({
      venueId: VENUE_ID,
      timeUpgradeMode: "DISABLED",
      canManage: true,
      isAdmin: false,
    });
    expect(paused.ok).toBe(true);
    if (paused.ok) {
      expect(paused.settings.timeUpgradeMode).toBe("DISABLED");
      expect(paused.settings.failedNotifications).toBe(1);
    }

    // Seed a second opening + eligible guest after pause
    store.tables.set("tbl-early-2", { ...store.tables.get("tbl-early")!, id: "tbl-early-2" });
    store.tables.set("tbl-late-2", { ...store.tables.get("tbl-late")!, id: "tbl-late-2" });
    seedReservation({
      id: "res-7pm-cancelled-2",
      tableId: "tbl-early-2",
      startTime: SLOT_7PM_START,
      endTime: SLOT_7PM_END,
      status: "CANCELLED",
    });
    seedReservation({
      id: "res-830pm-waiting",
      tableId: "tbl-late-2",
    });
    seedAuthorization({
      id: "auth-waiting",
      reservationId: "res-830pm-waiting",
    });

    const postPauseResult = await evaluateTimeUpgradeOpening({
      eventKey: "cancel:res-7pm-cancelled-2",
      venueId: VENUE_ID,
      source: "cancellation",
      serviceDate: SERVICE_DATE,
      slotStartTime: SLOT_7PM_START,
      slotEndTime: SLOT_7PM_END,
      tableId: "tbl-early-2",
      sourceReservationId: "res-7pm-cancelled-2",
      occurredAt: BASE_NOW,
      now: BASE_NOW,
    });
    expect(postPauseResult.outcome).toBe("disabled");
    expect(postPauseResult.moved).toBe(false);
    expect(store.reservations.get("res-830pm-waiting")!.startTime.toISOString()).toBe(
      SLOT_830PM_START.toISOString()
    );
    expect(store.authorizations.get("auth-waiting")!.status).toBe("ACTIVE");

    // The badge counts what staff can still act on, as the Host Stand does (#15186).
    const badge = async () =>
      (await venueTimeUpgradeService.getSettings({ venueId: VENUE_ID, canManage: true }))!
        .failedNotifications;
    expect(await badge()).toBe(1);
    serviceDay.current = "2026-07-11";
    expect(await badge()).toBe(0);
    serviceDay.current = SERVICE_DATE;
    const moved = store.reservations.get("res-830pm-committed")!;
    moved.status = "CANCELLED";
    expect(await badge()).toBe(0);
    moved.status = "CONFIRMED";

    // Already-committed Move #1 stays intact, visible, and actionable for manual host follow-up
    const ack = await venueTimeUpgradeService.acknowledgeFollowUp({
      venueId: VENUE_ID,
      authorizationId: auth1.id,
      actorId: "host-1",
      note: "Called guest to confirm 7:00 PM move",
      now: new Date(BASE_NOW.getTime() + 120_000),
    });
    expect(ack.ok).toBe(true);
    if (ack.ok) {
      expect(ack.change.consistent).toBe(true);
      expect(ack.change.notification?.status).toBe("FAILED");
      expect(ack.change.notification?.manualFollowUpNote).toBe(
        "Called guest to confirm 7:00 PM move"
      );
    }

    expect(await badge()).toBe(0);

    // Aggregate metrics keep FAILED honest even after manual host acknowledgment
    const report = await venueTimeUpgradeService.getReport({
      venueId: VENUE_ID,
      from: SERVICE_DATE,
      to: SERVICE_DATE,
    });
    expect(report!.notifications.failed).toBe(1);
    expect(report!.notifications.sent).toBe(0);
  });

  it("6. concurrent cancellations, competing parties, and terms drift cause zero double assignments or unauthorized moves", async () => {
    store.tables.set("tbl-late-2", { ...store.tables.get("tbl-late")!, id: "tbl-late-2" });
    seedReservation({
      id: "res-7pm-cancelled",
      tableId: "tbl-early",
      startTime: SLOT_7PM_START,
      endTime: SLOT_7PM_END,
      status: "CANCELLED",
    });

    // Competing Party 1 (authorized earlier -> must win deterministically)
    seedReservation({
      id: "res-comp-1",
      tableId: "tbl-late",
    });
    seedAuthorization({
      id: "auth-comp-1",
      reservationId: "res-comp-1",
      authorizedAt: new Date("2026-07-10T13:00:00.000Z"),
    });

    // Competing Party 2 (authorized later -> must stay at 8:30 PM)
    seedReservation({
      id: "res-comp-2",
      tableId: "tbl-late-2",
    });
    seedAuthorization({
      id: "auth-comp-2",
      reservationId: "res-comp-2",
      authorizedAt: new Date("2026-07-10T14:00:00.000Z"),
    });

    // Fire duplicate opening events concurrently + one distinct key targeting same freed table
    const [r1, r2, r3] = await Promise.all([
      evaluateTimeUpgradeOpening({
        eventKey: "cancel:res-7pm-cancelled",
        venueId: VENUE_ID,
        source: "cancellation",
        serviceDate: SERVICE_DATE,
        slotStartTime: SLOT_7PM_START,
        slotEndTime: SLOT_7PM_END,
        tableId: "tbl-early",
        sourceReservationId: "res-7pm-cancelled",
        occurredAt: BASE_NOW,
        now: BASE_NOW,
      }),
      evaluateTimeUpgradeOpening({
        eventKey: "cancel:res-7pm-cancelled",
        venueId: VENUE_ID,
        source: "cancellation",
        serviceDate: SERVICE_DATE,
        slotStartTime: SLOT_7PM_START,
        slotEndTime: SLOT_7PM_END,
        tableId: "tbl-early",
        sourceReservationId: "res-7pm-cancelled",
        occurredAt: BASE_NOW,
        now: BASE_NOW,
      }),
      evaluateTimeUpgradeOpening({
        eventKey: "cancel:res-7pm-cancelled:alt-key",
        venueId: VENUE_ID,
        source: "cancellation",
        serviceDate: SERVICE_DATE,
        slotStartTime: SLOT_7PM_START,
        slotEndTime: SLOT_7PM_END,
        tableId: "tbl-early",
        sourceReservationId: "res-7pm-cancelled",
        occurredAt: BASE_NOW,
        now: BASE_NOW,
      }),
    ]);

    const moved = [r1, r2, r3].filter((r) => r.moved);
    expect(moved).toHaveLength(1);
    expect(moved[0]!.matchedReservationId).toBe("res-comp-1");
    expect(store.authorizations.get("auth-comp-1")!.status).toBe("CONSUMED");
    expect(store.authorizations.get("auth-comp-2")!.status).toBe("ACTIVE");
    expect(store.reservations.get("res-comp-2")!.startTime.toISOString()).toBe(
      SLOT_830PM_START.toISOString()
    );
    expect(store.notifications.size).toBe(1);
    assertNoDoubleAssignments();

    // Party 2 has terms drift (deposit added) before another opening -> never moved
    store.tables.set("tbl-early-2", { ...store.tables.get("tbl-early")!, id: "tbl-early-2" });
    seedReservation({
      id: "res-7pm-cancelled-extra",
      tableId: "tbl-early-2",
      startTime: SLOT_7PM_START,
      endTime: SLOT_7PM_END,
      status: "CANCELLED",
    });
    store.reservations.get("res-comp-2")!.hasDeposit = true;

    const blockedDrift = await evaluateTimeUpgradeOpening({
      eventKey: "cancel:res-7pm-cancelled-extra",
      venueId: VENUE_ID,
      source: "cancellation",
      serviceDate: SERVICE_DATE,
      slotStartTime: SLOT_7PM_START,
      slotEndTime: SLOT_7PM_END,
      tableId: "tbl-early-2",
      sourceReservationId: "res-7pm-cancelled-extra",
      occurredAt: BASE_NOW,
      now: BASE_NOW,
    });
    expect(blockedDrift.moved).toBe(false);
    expect(blockedDrift.outcome).toBe("no_match");
    expect(store.reservations.get("res-comp-2")!.startTime.toISOString()).toBe(
      SLOT_830PM_START.toISOString()
    );
    assertNoDoubleAssignments();
  });
});
