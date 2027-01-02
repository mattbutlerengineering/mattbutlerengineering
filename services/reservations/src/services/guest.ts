import type {
  Guest,
  LapsingGuest,
  StaffNote,
  CommunicationPreference,
  CreateGuestRequest,
  UpdateGuestRequest,
  GuestSearchParams,
  GuestSegment,
  PaginatedResponse,
} from "@mbe/types";
import { REPEAT_VISIT_THRESHOLD, VIP_TAG, VIP_VISIT_THRESHOLD, hasGuestContact } from "@mbe/types";
import { paginate, toPaginationMeta, isPrismaNotFound } from "@mbe/database";
import { Prisma } from "../generated/prisma/index.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { prisma } from "./database.js";
import { findLapseCandidates } from "./lapse-candidates.js";
import { runLapsedGuestScan, type LapsedGuestScanDeps } from "./lapsed-guest-scan.js";
import { buildGuestUpdateData } from "./guest-identity.js";
import { assessGuestReliability } from "./guest-reliability.js";
import { findGuestIdByOldPhone } from "./guest-old-phone.js";
import type { CountryCode } from "libphonenumber-js";
import { normalizeGuestPhone } from "./guest-phone.js";
import { getPhoneCountry } from "./venue-phone-country.js";
import { guestTextMatch, sameNameGuestIds } from "./guest-search-text.js";
import { getCurrentVenueId } from "./venue-context-store.js";
import type { GuestExportRecord } from "./guest-export.js";
import { sameEmail } from "./email-match.js";

const EXPORT_BATCH_SIZE = 500;

/** Staff notes are stored oldest first; staff read the newest first. */
export function newestFirst(notes: readonly StaffNote[] | null): StaffNote[] {
  return [...(notes ?? [])].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

function mapPrismaGuest(guest: {
  id: string;
  venueId: string;
  email: string | null;
  phone: string | null;
  name: string;
  notes: string | null;
  visitCount: number;
  noShowCount: number;
  lastNoShowAt: Date | null;
  lifetimeSpend: Prisma.Decimal | null;
  lastVisit: Date | null;
  tags: unknown;
  communicationPreference: string;
  unsubscribed: boolean;
  dietaryRestrictions: unknown;
  staffNotes: unknown;
  createdAt: Date;
  updatedAt: Date;
}): Guest {
  // No VenueSettings is fetched on this read path, so the shared default
  // threshold applies (unchanged from pre-#3230 behavior).
  const riskScore = assessGuestReliability(
    {
      noShowCount: guest.noShowCount,
      visitCount: guest.visitCount,
      lastNoShowAt: guest.lastNoShowAt,
    },
    null
  );

  return {
    id: guest.id,
    venueId: guest.venueId,
    email: guest.email,
    phone: guest.phone,
    name: guest.name,
    notes: guest.notes,
    visitCount: guest.visitCount,
    noShowCount: guest.noShowCount,
    lastNoShowAt: guest.lastNoShowAt?.toISOString() ?? null,
    riskScore,
    lifetimeSpend: guest.lifetimeSpend?.toString() ?? null,
    lastVisit: guest.lastVisit?.toISOString() ?? null,
    tags: guest.tags as string[] | null,
    communicationPreference: guest.communicationPreference as CommunicationPreference,
    unsubscribed: guest.unsubscribed,
    dietaryRestrictions: guest.dietaryRestrictions as string[] | null,
    staffNotes: newestFirst(guest.staffNotes as StaffNote[] | null),
    createdAt: guest.createdAt.toISOString(),
    updatedAt: guest.updatedAt.toISOString(),
  };
}

/**
 * VIP / New counts using the shared segment rules (`classifyGuestSegment` in @mbe/types):
 * VIP = `vip` tag (any case) OR VIP_VISIT_THRESHOLD+ visits; New = not VIP and fewer than
 * REPEAT_VISIT_THRESHOLD visits. Tags are a JSON array, so membership needs SQL — Prisma's
 * `array_contains` is case-sensitive and would disagree with the client badge.
 */
async function countVipAndNew(venueId: string): Promise<{ vip: number; fresh: number }> {
  // `$queryRaw` bypasses venue-scoped-prisma's per-call wrap and `guests` is FORCE RLS, so open
  // an explicit transaction and set app.venue_id first or the count sees 0 rows (ADR-026 part 6).
  const rows = await inVenueTransaction(prisma, venueId, async (tx) => {
    return tx.$queryRaw<{ vip: number; fresh: number }[]>`
    SELECT
      count(*) FILTER (WHERE is_vip)::int AS vip,
      count(*) FILTER (WHERE NOT is_vip AND visit_count < ${REPEAT_VISIT_THRESHOLD})::int AS fresh
    FROM (
      SELECT
        visit_count,
        (
          visit_count >= ${VIP_VISIT_THRESHOLD}
          OR CASE
            WHEN jsonb_typeof(tags) = 'array' THEN EXISTS (
              SELECT 1 FROM jsonb_array_elements_text(tags) AS tag WHERE lower(tag) = ${VIP_TAG}
            )
            ELSE false
          END
        ) AS is_vip
      FROM guests
      WHERE venue_id = ${venueId}
    ) AS g`;
  });
  return { vip: rows[0]?.vip ?? 0, fresh: rows[0]?.fresh ?? 0 };
}

/** The venue's phone country, read only when there is a phone to normalise. */
async function phoneCountryFor(
  venueId: string | null | undefined,
  phone: string | null | undefined
): Promise<CountryCode | null> {
  return venueId && phone ? getPhoneCountry(prisma, venueId) : null;
}

/** The Prisma update payload for a `PATCH /guests/:id` body: replace, not merge. */
function patchUpdateData(
  data: UpdateGuestRequest,
  country: CountryCode | null
): Prisma.GuestUpdateInput {
  const updateData: Prisma.GuestUpdateInput = {};
  if (data.email !== undefined) updateData.email = data.email;
  if (data.phone !== undefined) updateData.phone = normalizeGuestPhone(data.phone, country);
  if (data.name !== undefined) updateData.name = data.name;
  if (data.notes !== undefined) updateData.notes = data.notes;
  if (data.tags !== undefined) {
    updateData.tags = data.tags === null ? Prisma.DbNull : data.tags;
  }
  if (data.dietaryRestrictions !== undefined) {
    updateData.dietaryRestrictions =
      data.dietaryRestrictions === null ? Prisma.DbNull : data.dietaryRestrictions;
  }
  return updateData;
}

function isPrismaUniqueViolation(err: unknown): boolean {
  return (
    err !== null &&
    typeof err === "object" &&
    "code" in err &&
    (err as { code: string }).code === "P2002"
  );
}

/**
 * Whether another guest at the venue has this address, in any capitals (#14998). The unique key is
 * case-sensitive, so the lock is what stops two writes at once; it lasts until `tx` ends.
 */
async function isEmailTaken(
  tx: Prisma.TransactionClient,
  venueId: string,
  email: string,
  exceptId?: string
): Promise<boolean> {
  const lockKey = `guest_email:${venueId}:${email.toLowerCase()}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;
  const holder = await tx.guest.findFirst({
    where: { venueId, email: sameEmail(email), ...(exceptId ? { id: { not: exceptId } } : {}) },
  });
  return Boolean(holder);
}

/** Inserts a guest, refusing an address that another guest at the venue already has. */
async function insertGuestRow(
  venueId: string,
  email: string | null | undefined,
  insert: Prisma.GuestUncheckedCreateInput
) {
  if (!email) return prisma.guest.create({ data: insert });
  return inVenueTransaction(prisma, venueId, async (tx) => {
    if (await isEmailTaken(tx, venueId, email)) {
      // Shaped like the unique-key violation, which callers already handle.
      throw Object.assign(new Error("Unique constraint failed on the email"), { code: "P2002" });
    }
    return tx.guest.create({ data: insert });
  });
}

interface FindOrCreateGuestInput {
  email?: string;
  phone?: string;
  name: string;
  notes?: string;
  dietaryRestrictions?: string[];
}

/**
 * The guest with this normalised phone, else one stored in an old format (#14563): booking again
 * must not give them a second profile. Every read always runs, so timing does not tell a known
 * phone from an unknown one (`resolveGuestLink` relies on this).
 */
async function findGuestRowByPhone(venueId: string, phone: string, country: CountryCode | null) {
  const [current, oldPhoneGuestId] = await Promise.all([
    prisma.guest.findUnique({ where: { venueId_phone: { venueId, phone } } }),
    findGuestIdByOldPhone(venueId, phone, country),
  ]);
  const oldPhoneGuest = await prisma.guest.findUnique({ where: { id: oldPhoneGuestId ?? "" } });
  return current ?? oldPhoneGuest;
}

async function findGuestByContact(
  venueId: string,
  data: Pick<FindOrCreateGuestInput, "email" | "phone">,
  country: CountryCode | null
) {
  const phone = normalizeGuestPhone(data.phone, country);
  // Resolve identity: email takes precedence over phone. Email matches
  // case-insensitively, same as findByEmail.
  return (
    (data.email
      ? await prisma.guest.findFirst({
          where: { venueId, email: sameEmail(data.email) },
        })
      : null) ?? (phone ? await findGuestRowByPhone(venueId, phone, country) : null)
  );
}

async function mergeGuestRecord(
  existing: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    dietaryRestrictions: unknown;
    notes: string | null;
    [key: string]: unknown;
  },
  data: FindOrCreateGuestInput,
  country: Awaited<ReturnType<typeof phoneCountryFor>>
): Promise<Guest> {
  const snapshot = {
    id: existing.id,
    name: existing.name,
    email: existing.email,
    phone: existing.phone,
    dietaryRestrictions: existing.dietaryRestrictions as string[] | null,
    notes: existing.notes,
  };
  const updateData = buildGuestUpdateData(snapshot, data);
  // The same number in an old format is rewritten, whoever typed it.
  if (
    existing.phone &&
    data.phone &&
    existing.phone !== data.phone &&
    normalizeGuestPhone(existing.phone, country) === data.phone
  ) {
    updateData.phone = data.phone;
  }
  if (Object.keys(updateData).length > 0) {
    const update = (changes: typeof updateData) =>
      prisma.guest.update({ where: { id: existing.id }, data: changes });
    const updated = await update(updateData).catch((err: unknown) => {
      // Another guest here already has this phone, such as a partner: each keeps their own.
      if (updateData.phone === undefined || !isPrismaUniqueViolation(err)) throw err;
      return update({ ...updateData, phone: undefined });
    });
    return mapPrismaGuest(updated);
  }
  return mapPrismaGuest(existing as Parameters<typeof mapPrismaGuest>[0]);
}

export const guestService = {
  async list(venueId: string, page: number, limit: number): Promise<PaginatedResponse<Guest>> {
    const [guests, total] = await Promise.all([
      prisma.guest.findMany({
        where: { venueId },
        ...paginate({ page, limit }),
        // Names repeat: without the id, equal names can move between pages and drop a guest.
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
      prisma.guest.count({ where: { venueId } }),
    ]);

    return {
      data: guests.map((g) => mapPrismaGuest(g)),
      pagination: toPaginationMeta(page, limit, total),
    };
  },

  /**
   * Keyset-paged read for the CSV export (#13704): one bounded batch at a time, so a large venue
   * never loads whole into memory. Selects only the export columns (no ids, notes or tokens
   * leave the database layer). Must be consumed inside the venue's RLS context.
   */
  async *exportBatches(
    venueId: string,
    batchSize = EXPORT_BATCH_SIZE
  ): AsyncGenerator<GuestExportRecord[]> {
    let cursor: string | undefined;
    for (;;) {
      const rows = await prisma.guest.findMany({
        where: { venueId },
        orderBy: { id: "asc" },
        take: batchSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          visitCount: true,
          noShowCount: true,
          lastVisit: true,
          lifetimeSpend: true,
          tags: true,
          dietaryRestrictions: true,
          communicationPreference: true,
          unsubscribed: true,
        },
      });
      if (rows.length === 0) return;
      yield rows.map(({ id: _id, ...row }) => ({
        ...row,
        lifetimeSpend: row.lifetimeSpend?.toString() ?? null,
        tags: row.tags as string[] | null,
        dietaryRestrictions: row.dietaryRestrictions as string[] | null,
      }));
      if (rows.length < batchSize) return;
      cursor = rows[rows.length - 1]?.id;
    }
  },

  async getById(id: string): Promise<Guest | null> {
    const guest = await prisma.guest.findUnique({ where: { id } });
    return guest ? mapPrismaGuest(guest) : null;
  },

  // Case-insensitive: a guest who typed their email with different casing than
  // the one on file (autofill, a capitalized first letter, ...) is still the
  // same guest, not a stranger.
  async findByEmail(venueId: string, email: string): Promise<Guest | null> {
    const guest = await prisma.guest.findFirst({
      where: { venueId, email: sameEmail(email) },
    });
    return guest ? mapPrismaGuest(guest) : null;
  },

  async findByPhone(venueId: string, rawPhone: string): Promise<Guest | null> {
    const country = await getPhoneCountry(prisma, venueId);
    const phone = normalizeGuestPhone(rawPhone, country);
    if (!phone) return null;
    const guest = await findGuestRowByPhone(venueId, phone, country);
    return guest ? mapPrismaGuest(guest) : null;
  },

  /**
   * Identity resolution: Find existing guest by email or phone, or create new one.
   * Merges dietary restrictions (union, no duplicates) when updating an existing guest.
   */
  async findOrCreate(venueId: string, input: FindOrCreateGuestInput): Promise<Guest> {
    const country = await phoneCountryFor(venueId, input.phone);
    // Normalise once so lookup, merge and create all see the same phone (#14279).
    const data: FindOrCreateGuestInput = {
      ...input,
      phone: normalizeGuestPhone(input.phone, country) ?? undefined,
    };
    const existing = await findGuestByContact(venueId, data, country);
    if (existing) return mergeGuestRecord(existing, data, country);

    // Create new guest — no no-shows yet. If a concurrent request inserted
    // the same email/phone first (P2002), re-read and merge the winning row.
    try {
      const guest = await insertGuestRow(venueId, data.email, {
        venueId,
        email: data.email,
        phone: data.phone,
        name: data.name,
        ...(data.notes ? { notes: data.notes } : {}),
        ...(data.dietaryRestrictions && data.dietaryRestrictions.length > 0
          ? { dietaryRestrictions: data.dietaryRestrictions }
          : {}),
      });
      return mapPrismaGuest(guest);
    } catch (err: unknown) {
      if (isPrismaUniqueViolation(err)) {
        const raced = await findGuestByContact(venueId, data, country);
        if (raced) return mergeGuestRecord(raced, data, country);
      }
      throw err;
    }
  },

  async create(data: CreateGuestRequest): Promise<Guest> {
    const country = await phoneCountryFor(data.venueId, data.phone);
    const guest = await insertGuestRow(data.venueId, data.email, {
      venueId: data.venueId,
      email: data.email,
      phone: normalizeGuestPhone(data.phone, country) ?? undefined,
      name: data.name,
      notes: data.notes,
      tags: data.tags,
      ...(data.dietaryRestrictions !== undefined
        ? { dietaryRestrictions: data.dietaryRestrictions }
        : {}),
    });
    return mapPrismaGuest(guest);
  },

  async update(id: string, data: UpdateGuestRequest): Promise<Guest | null> {
    try {
      const country = await phoneCountryFor(getCurrentVenueId(), data.phone);
      const guest = await prisma.guest.update({
        where: { id },
        data: patchUpdateData(data, country),
      });
      return mapPrismaGuest(guest);
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return null;
      throw err;
    }
  },

  /**
   * Like `update`, but when the patch touches `email` or `phone`, locks the
   * guest row and re-reads its current contact inside the same transaction
   * before deciding, so two concurrent patches that each clear a different
   * field (one clearing email, the other phone) can't both independently see
   * the other field still populated and each pass the contact-required check
   * — the race PR #11980's review caught in the separate read-then-write.
   */
  async updateContactGuarded(
    id: string,
    data: UpdateGuestRequest
  ): Promise<
    { kind: "ok"; guest: Guest | null } | { kind: "no_contact" } | { kind: "email_taken" }
  > {
    if (data.email === undefined && data.phone === undefined) {
      return { kind: "ok", guest: await this.update(id, data) };
    }
    const country = await phoneCountryFor(getCurrentVenueId(), data.phone);
    return inVenueTransaction(prisma, getCurrentVenueId(), async (tx) => {
      const [current] = await tx.$queryRaw<
        Array<{ venue_id: string; email: string | null; phone: string | null }>
      >`
        SELECT venue_id, email, phone FROM guests WHERE id = ${id} FOR UPDATE
      `;
      if (!current) return { kind: "ok", guest: null };

      const nextEmail = data.email !== undefined ? data.email : current.email;
      const nextPhone =
        data.phone !== undefined ? normalizeGuestPhone(data.phone, country) : current.phone;
      if (!hasGuestContact({ email: nextEmail, phone: nextPhone })) {
        return { kind: "no_contact" };
      }
      // A profile that already has a case-variant twin keeps its own address.
      if (
        data.email &&
        data.email.toLowerCase() !== current.email?.toLowerCase() &&
        (await isEmailTaken(tx, current.venue_id, data.email, id))
      ) {
        return { kind: "email_taken" };
      }

      const guest = await tx.guest.update({ where: { id }, data: patchUpdateData(data, country) });
      return { kind: "ok", guest: mapPrismaGuest(guest) };
    });
  },

  async delete(id: string): Promise<boolean> {
    try {
      await prisma.guest.delete({ where: { id } });
      return true;
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return false;
      throw err;
    }
  },

  /**
   * Append a staff note to a guest. Returns updated guest or null if not found.
   * Notes are stored as a JSON array; the service always returns them newest-first.
   */
  async addNote(id: string, text: string, createdBy: string): Promise<Guest | null> {
    return inVenueTransaction(prisma, getCurrentVenueId(), async (tx) => {
      const [current] = await tx.$queryRaw<Array<{ staff_notes: unknown }>>`
        SELECT staff_notes FROM guests WHERE id = ${id} FOR UPDATE
      `;
      if (!current) return null;

      const existingNotes = Array.isArray(current.staff_notes)
        ? (current.staff_notes as StaffNote[])
        : [];
      const newNote: StaffNote = {
        text,
        createdBy,
        createdAt: new Date().toISOString(),
      };
      const updatedNotes: StaffNote[] = [...existingNotes, newNote];

      const guest = await tx.guest.update({
        where: { id },
        data: { staffNotes: updatedNotes as unknown as Prisma.InputJsonValue },
      });
      return mapPrismaGuest(guest);
    });
  },

  /**
   * Update visit statistics after a completed reservation.
   *
   * Accepts an optional transaction client so reservationService.update can
   * run this write in the SAME transaction as the COMPLETED status change.
   */
  async recordVisit(
    guestId: string,
    visitDate: Date,
    spendAmount?: number,
    client: Prisma.TransactionClient = prisma
  ): Promise<Guest | null> {
    try {
      const guest = await client.guest.update({
        where: { id: guestId },
        data: {
          visitCount: { increment: 1 },
          ...(spendAmount !== undefined && {
            lifetimeSpend: { increment: spendAmount },
          }),
        },
      });
      // An old booking can be closed after a newer one, so the date only moves forward.
      if (guest.lastVisit && guest.lastVisit >= visitDate) return mapPrismaGuest(guest);
      return mapPrismaGuest(
        await client.guest.update({ where: { id: guestId }, data: { lastVisit: visitDate } })
      );
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return null;
      throw err;
    }
  },

  /**
   * Increment no-show counter on the guest record after a NO_SHOW transition.
   *
   * Accepts an optional transaction client so callers (reservationService.update)
   * can run this write in the SAME transaction as the reservation status
   * change (#3231) — a failure here must roll back the status change too,
   * instead of being dropped by a fire-and-forget `.catch()`.
   */
  async recordNoShow(
    guestId: string,
    noShowDate: Date,
    client: Prisma.TransactionClient = prisma
  ): Promise<Guest | null> {
    try {
      const guest = await client.guest.update({
        where: { id: guestId },
        data: {
          noShowCount: { increment: 1 },
        },
      });
      // An old booking can be recorded after a newer one, so the date only moves forward.
      if (guest.lastNoShowAt && guest.lastNoShowAt >= noShowDate) return mapPrismaGuest(guest);
      return mapPrismaGuest(
        await client.guest.update({ where: { id: guestId }, data: { lastNoShowAt: noShowDate } })
      );
    } catch (err: unknown) {
      if (isPrismaNotFound(err)) return null;
      throw err;
    }
  },

  /**
   * Search guests by name, email, or phone.
   */
  async search(params: GuestSearchParams): Promise<PaginatedResponse<Guest>> {
    const { venueId, query, tags, hasNotVisitedInDays, minVisitCount, maxVisitCount } = params;

    const where: Prisma.GuestWhereInput = { venueId };

    // Text search on name, email, phone
    const conditions: Prisma.GuestWhereInput[] = [];

    const textMatch = query
      ? await guestTextMatch(query, venueId, (work) => inVenueTransaction(prisma, venueId, work))
      : null;
    if (textMatch) conditions.push(textMatch);

    // Filter by tags (JSON array contains)
    if (tags && tags.length > 0) {
      where.tags = { array_contains: tags };
    }

    // Filter by last visit date
    if (hasNotVisitedInDays) {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - hasNotVisitedInDays);
      conditions.push({
        OR: [{ lastVisit: { lt: cutoffDate } }, { lastVisit: null }],
      });
    }

    if (conditions.length > 0) {
      where.AND = conditions;
    }

    // Filter by visit count
    if (minVisitCount !== undefined) {
      where.visitCount = { ...(where.visitCount as object), gte: minVisitCount };
    }
    if (maxVisitCount !== undefined) {
      where.visitCount = { ...(where.visitCount as object), lte: maxVisitCount };
    }

    const SEARCH_LIMIT = 50;
    const orderBy: Prisma.GuestOrderByWithRelationInput[] = [
      // Postgres puts nulls first on DESC, which would fill the page with never-visited guests.
      { lastVisit: { sort: "desc", nulls: "last" } },
      { name: "asc" },
    ];
    // Guests whose name is exactly the query go first, so 50 longer names can't push them off (#15675).
    const sameNameIds = query
      ? await sameNameGuestIds(
          query,
          venueId,
          (work) => inVenueTransaction(prisma, venueId, work),
          SEARCH_LIMIT
        )
      : [];
    const [sameName, page, total] = await Promise.all([
      sameNameIds.length > 0
        ? prisma.guest.findMany({
            where: { AND: [where, { id: { in: sameNameIds } }] },
            orderBy,
            take: SEARCH_LIMIT,
          })
        : Promise.resolve([]),
      prisma.guest.findMany({ where, ...paginate({ page: 1, limit: SEARCH_LIMIT }), orderBy }),
      prisma.guest.count({ where }),
    ]);
    const sameNameSeen = new Set(sameName.map((g) => g.id));
    const guests = [...sameName, ...page.filter((g) => !sameNameSeen.has(g.id))].slice(
      0,
      SEARCH_LIMIT
    );

    return {
      data: guests.map((g) => mapPrismaGuest(g)),
      pagination: toPaginationMeta(1, SEARCH_LIMIT, total),
    };
  },

  /**
   * Get guest segments for a venue.
   */
  async getSegments(venueId: string): Promise<GuestSegment[]> {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const ninetyDaysAgo = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);

    const [totalGuests, recentVisitors, atRiskGuests, lapsedGuests, segmentCounts] =
      await Promise.all([
        prisma.guest.count({ where: { venueId } }),
        prisma.guest.count({ where: { venueId, lastVisit: { gte: thirtyDaysAgo } } }),
        prisma.guest.count({
          where: { venueId, lastVisit: { lt: thirtyDaysAgo, gte: ninetyDaysAgo } },
        }),
        prisma.guest.count({
          where: {
            venueId,
            OR: [{ lastVisit: { lt: ninetyDaysAgo } }, { lastVisit: null, visitCount: { gt: 0 } }],
          },
        }),
        countVipAndNew(venueId),
      ]);
    const { vip: vipGuests, fresh: newGuests } = segmentCounts;

    return [
      { name: "All Guests", description: "Total guests in database", count: totalGuests },
      {
        name: "VIP",
        description: `Tagged VIP or ${VIP_VISIT_THRESHOLD}+ visits`,
        count: vipGuests,
      },
      { name: "Recent", description: "Visited in the last 30 days", count: recentVisitors },
      { name: "At Risk", description: "No visit in 30-90 days", count: atRiskGuests },
      { name: "Lapsed", description: "No visit in 90+ days", count: lapsedGuests },
      { name: "New", description: `Fewer than ${REPEAT_VISIT_THRESHOLD} visits`, count: newGuests },
    ];
  },

  async markUnsubscribed(id: string): Promise<void> {
    await prisma.guest.update({
      where: { id },
      data: { unsubscribed: true },
    });
  },

  /** `emitLapsingGuests` publishes the result to live SSE clients (the caller's live emitter). */
  async scanLapsedGuests(
    venueId: string,
    emitLapsingGuests: LapsedGuestScanDeps["emitLapsingGuests"]
  ): Promise<LapsingGuest[]> {
    return runLapsedGuestScan(venueId, {
      findGuestsForScan: (vid) => findLapseCandidates(prisma, vid),
      emitLapsingGuests,
    });
  },
};
