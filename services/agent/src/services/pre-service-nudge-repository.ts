import { NUDGE_SIGNALS, NUDGE_SUPPRESS_AFTER, type NudgeSignal } from "@mbe/types";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";

/**
 * Per-venue nudge state (#12054). Both tables carry FORCE ROW LEVEL SECURITY keyed on
 * `app.venue_id` (ADR-026), so every call runs in one transaction whose first statement sets it:
 * a query that forgot the venue returns no rows instead of another venue's. Every `where` still
 * names `venueId` as well.
 */

export interface NudgeState {
  /** Signals dismissed for the given service. */
  readonly dismissed: ReadonlySet<NudgeSignal>;
  /** Signals the venue stopped seeing. */
  readonly suppressed: ReadonlySet<NudgeSignal>;
}

export interface PreServiceNudgeRepository {
  state(venueId: string, serviceKey: string): Promise<NudgeState>;
  /** Records that these signals were shown for the service (a shown, undismissed nudge breaks a streak). */
  recordShown(venueId: string, serviceKey: string, signals: readonly NudgeSignal[]): Promise<void>;
  dismiss(
    venueId: string,
    signal: NudgeSignal,
    serviceKey: string
  ): Promise<{ readonly suppressed: boolean }>;
  /** Shows the signal again and forgets its dismissal history, so one more dismissal does not re-suppress it. */
  reenable(venueId: string, signal: NudgeSignal): Promise<void>;
}

const isSignal = (value: string): value is NudgeSignal =>
  (NUDGE_SIGNALS as readonly string[]).includes(value);

const signalsOf = (rows: readonly { readonly signal: string }[]): Set<NudgeSignal> =>
  new Set(rows.map((r) => r.signal).filter(isSignal));

/** Runs `fn` in a transaction scoped to the venue for RLS. */
function inVenue<T>(venueId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.venue_id', ${venueId}, true)`;
    return fn(tx);
  });
}

export const prismaPreServiceNudgeRepository: PreServiceNudgeRepository = {
  state: (venueId, serviceKey) =>
    inVenue(venueId, async (tx) => {
      const [dismissals, suppressions] = await Promise.all([
        tx.preServiceNudgeDismissal.findMany({
          where: { venueId, serviceKey, dismissedAt: { not: null } },
          select: { signal: true },
        }),
        tx.preServiceNudgeSuppression.findMany({ where: { venueId }, select: { signal: true } }),
      ]);
      return { dismissed: signalsOf(dismissals), suppressed: signalsOf(suppressions) };
    }),

  recordShown: (venueId, serviceKey, signals) =>
    inVenue(venueId, async (tx) => {
      if (signals.length === 0) return;
      await tx.preServiceNudgeDismissal.createMany({
        data: signals.map((signal) => ({ venueId, signal, serviceKey })),
        skipDuplicates: true,
      });
    }),

  dismiss: (venueId, signal, serviceKey) =>
    inVenue(venueId, async (tx) => {
      const key = { venueId_signal_serviceKey: { venueId, signal, serviceKey } };
      await tx.preServiceNudgeDismissal.upsert({
        where: key,
        update: { dismissedAt: new Date() },
        create: { venueId, signal, serviceKey, dismissedAt: new Date() },
      });
      const recent = await tx.preServiceNudgeDismissal.findMany({
        where: { venueId, signal },
        orderBy: { serviceKey: "desc" },
        take: NUDGE_SUPPRESS_AFTER,
        select: { serviceKey: true, dismissedAt: true },
      });
      const suppressed =
        recent.length === NUDGE_SUPPRESS_AFTER && recent.every((r) => r.dismissedAt !== null);
      if (suppressed) {
        await tx.preServiceNudgeSuppression.upsert({
          where: { venueId_signal: { venueId, signal } },
          update: {},
          create: { venueId, signal },
        });
      }
      return { suppressed };
    }),

  reenable: (venueId, signal) =>
    inVenue(venueId, async (tx) => {
      await tx.preServiceNudgeSuppression.deleteMany({ where: { venueId, signal } });
      await tx.preServiceNudgeDismissal.deleteMany({ where: { venueId, signal } });
    }),
};
