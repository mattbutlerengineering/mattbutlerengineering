import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Prisma, type PrismaClient } from "../generated/prisma/index.js";
import { db } from "../services/database.js";
import {
  planPhoneMerge,
  type MergeableGuest,
  type MergedGuestData,
  type ReviewReason,
} from "../services/guest-phone-merge.js";
import type { CountryCode } from "libphonenumber-js";
import { normalizeGuestPhone } from "../services/guest-phone.js";
import { inVenueTransaction } from "../services/in-venue-transaction.js";
import { getPhoneCountry } from "../services/venue-phone-country.js";
import { getAllVenueIds } from "../services/lapsed-guest-cron.js";

/**
 * One-off backfill (#14314): rewrites guest phones stored before #14279 to the normalised form and
 * merges profiles that turn out to share a number. Dry run unless `--apply` is given.
 *
 *   node --conditions production dist/scripts/merge-guest-phones.js [--venue <id>] [--apply]
 *   pnpm --dir services/reservations db:merge-guest-phones [--venue <id>] [--apply]
 *
 * An applied merge deletes the absorbed profiles and cannot be undone except from a backup. Each
 * phone number is its own transaction, so one failure leaves the others done, and a second run picks
 * up what is left. Save the report: it is the only record of which profile went into which. It holds ids and counts only, never a name, phone or email.
 */

export interface MergedProfiles {
  venueId: string;
  survivorId: string;
  absorbedIds: string[];
}

export interface MergeGuestPhonesReport {
  applied: boolean;
  venues: number;
  /** Lone profiles whose phone changes format. */
  rewritten: number;
  /** Each merge: the profile kept and the ones removed. After `--apply` this is the only record. */
  merged: MergedProfiles[];
  /** Phones with no digits in them; left as they are. */
  unreadable: number;
  review: Array<{ venueId: string; reasons: ReviewReason[]; guestIds: string[] }>;
  failed: Array<{ venueId: string; guestIds: string[]; code: string }>;
}

const guestInclude = {
  memberships: { select: { id: true } },
  guestAgentTokens: { select: { revokedAt: true, expiresAt: true } },
} satisfies Prisma.GuestInclude;

type GuestRow = Prisma.GuestGetPayload<{ include: typeof guestInclude }>;

function toMergeable(row: GuestRow, now: Date): MergeableGuest {
  return {
    ...row,
    lifetimeSpendCents: row.lifetimeSpend === null ? null : row.lifetimeSpend.mul(100).toNumber(),
    hasMembership: row.memberships.length > 0,
    hasLiveAgentToken: row.guestAgentTokens.some(
      (token) => !token.revokedAt && (!token.expiresAt || token.expiresAt > now)
    ),
  };
}

function toUpdateInput(data: MergedGuestData): Prisma.GuestUpdateInput {
  const { lifetimeSpendCents, tags, dietaryRestrictions, staffNotes, ...rest } = data;
  const list = (value: unknown[]) =>
    value.length > 0 ? (value as Prisma.InputJsonValue) : Prisma.DbNull;
  return {
    ...rest,
    ...(lifetimeSpendCents !== undefined && {
      lifetimeSpend:
        lifetimeSpendCents === null ? null : new Prisma.Decimal(lifetimeSpendCents).div(100),
    }),
    ...(tags && { tags: list(tags) }),
    ...(dietaryRestrictions && { dietaryRestrictions: list(dietaryRestrictions) }),
    ...(staffNotes && { staffNotes: list(staffNotes) }),
  };
}

/**
 * Keeps the most recent claim, so a guest who was sent a win-back is not sent another. The app role
 * may not delete these rows; leftovers go with their absorbed profile (ON DELETE CASCADE).
 */
async function keepLatestWinBack(
  tx: Prisma.TransactionClient,
  survivorId: string,
  absorbedIds: string[]
): Promise<void> {
  const rows = await tx.guestWinBack.findMany({
    where: { guestId: { in: [survivorId, ...absorbedIds] } },
    orderBy: { claimedAt: { sort: "desc", nulls: "last" } },
  });
  const [newest] = rows;
  if (!newest || newest.guestId === survivorId) return;
  const own = rows.find((row) => row.guestId === survivorId);
  if (own) {
    const { claimedAt, sentAt } = newest;
    await tx.guestWinBack.update({ where: { id: own.id }, data: { claimedAt, sentAt } });
  } else {
    await tx.guestWinBack.update({ where: { id: newest.id }, data: { guestId: survivorId } });
  }
}

async function applyMerge(
  tx: Prisma.TransactionClient,
  survivorId: string,
  absorbedIds: string[],
  data: MergedGuestData
): Promise<void> {
  if (absorbedIds.length > 0) {
    const from = { where: { guestId: { in: absorbedIds } }, data: { guestId: survivorId } };
    // Raw, because Prisma would reset updated_at, which is read as when a booking was cancelled or
    // its party left (#14560).
    await tx.$executeRaw`UPDATE reservations SET guest_id = ${survivorId} WHERE guest_id IN (${Prisma.join(absorbedIds)})`;
    await tx.guestMembership.updateMany(from);
    await tx.guestAgentToken.updateMany(from);
    await keepLatestWinBack(tx, survivorId, absorbedIds);
    // Before the update: phone, email and Stripe customer are unique.
    await tx.guest.deleteMany({ where: { id: { in: absorbedIds } } });
  }
  await tx.guest.update({ where: { id: survivorId }, data: toUpdateInput(data) });
}

/** Guest ids per normalised phone, for each phone that needs a rewrite or a merge. */
async function findWork(
  prisma: PrismaClient,
  venueId: string
): Promise<{ groups: Map<string, string[]>; unreadable: number; country: CountryCode | null }> {
  const { rows, country } = await inVenueTransaction(prisma, venueId, async (tx) => ({
    country: await getPhoneCountry(tx, venueId),
    rows: await tx.guest.findMany({
      where: { venueId, phone: { not: null } },
      select: { id: true, phone: true },
    }),
  }));
  const byPhone = new Map<string, typeof rows>();
  let unreadable = 0;
  for (const row of rows) {
    const phone = normalizeGuestPhone(row.phone, country);
    if (phone) byPhone.set(phone, [...(byPhone.get(phone) ?? []), row]);
    else unreadable += 1;
  }
  const groups = new Map<string, string[]>();
  for (const [phone, group] of byPhone) {
    if (group.some((row) => row.phone !== phone)) {
      groups.set(
        phone,
        group.map((row) => row.id)
      );
    }
  }
  return { groups, unreadable, country };
}

async function mergeGroup(
  prisma: PrismaClient,
  venueId: string,
  phone: string,
  guestIds: string[],
  country: CountryCode | null,
  apply: boolean
) {
  return inVenueTransaction(prisma, venueId, async (tx) => {
    if (apply) {
      await tx.$queryRaw`
        SELECT id FROM guests WHERE id IN (${Prisma.join(guestIds)}) ORDER BY id FOR UPDATE
      `;
    }
    const rows = await tx.guest.findMany({
      where: { venueId, id: { in: guestIds } },
      include: guestInclude,
      orderBy: { id: "asc" },
    });
    // Staff may have edited a phone since the scan.
    const current = rows.filter((row) => normalizeGuestPhone(row.phone, country) === phone);
    if (!current.some((row) => row.phone !== phone)) return null;

    const now = new Date();
    const plan = planPhoneMerge(
      current.map((row) => toMergeable(row, now)),
      country
    );
    if (plan.kind === "merge" && apply) {
      await applyMerge(tx, plan.survivorId, plan.absorbedIds, plan.data);
    }
    return plan;
  });
}

/** The message can quote the row, so only the code is reported. */
function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "unknown";
}

export async function mergeGuestPhones(
  prisma: PrismaClient,
  options: { apply: boolean; venueId?: string; onMerge?: (merge: MergedProfiles) => void }
): Promise<MergeGuestPhonesReport> {
  const allVenueIds = await getAllVenueIds(prisma);
  if (options.venueId !== undefined && !allVenueIds.includes(options.venueId)) {
    throw new Error(`Unknown venue: "${options.venueId}"`);
  }
  const venueIds = options.venueId === undefined ? allVenueIds : [options.venueId];
  const report: MergeGuestPhonesReport = {
    applied: options.apply,
    venues: venueIds.length,
    rewritten: 0,
    merged: [],
    unreadable: 0,
    review: [],
    failed: [],
  };
  for (const venueId of venueIds) {
    let groups = new Map<string, string[]>();
    let country: CountryCode | null = null;
    try {
      const work = await findWork(prisma, venueId);
      ({ groups, country } = work);
      report.unreadable += work.unreadable;
    } catch (error) {
      report.failed.push({ venueId, guestIds: [], code: errorCode(error) });
    }
    for (const [phone, guestIds] of groups) {
      try {
        const plan = await mergeGroup(prisma, venueId, phone, guestIds, country, options.apply);
        if (plan?.kind === "review") {
          report.review.push({ venueId, reasons: plan.reasons, guestIds: plan.guestIds });
        } else if (plan && plan.absorbedIds.length > 0) {
          const { survivorId, absorbedIds } = plan;
          const merge = { venueId, survivorId, absorbedIds };
          report.merged.push(merge);
          options.onMerge?.(merge);
        } else if (plan) {
          report.rewritten += 1;
        }
      } catch (error) {
        report.failed.push({ venueId, guestIds, code: errorCode(error) });
      }
    }
  }
  return report;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { apply: { type: "boolean", default: false }, venue: { type: "string" } },
  });
  const prisma = db.prisma as unknown as PrismaClient;
  try {
    const report = await mergeGuestPhones(prisma, {
      apply: values.apply,
      venueId: values.venue,
      // As each one commits, so a run that is killed still leaves a record.
      onMerge: (merge) => process.stderr.write(`${JSON.stringify(merge)}\n`),
    });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.failed.length > 0 ? 1 : 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

// Compare real paths: import.meta.url is already resolved, argv[1] may be a symlink.
const entry = process.argv[1];
if (entry && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry)) {
  void main();
}
