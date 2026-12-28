import type { FastifyBaseLogger } from "fastify";
import type { Guest, LapsingGuest, VenueSettings } from "@mbe/types";
import type { Prisma, PrismaClient } from "../generated/prisma/index.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { LapsedGuestScanDeps } from "./lapsed-guest-scan.js";
import { runLapsedGuestScan } from "./lapsed-guest-scan.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { assumeAppRole } from "./assume-app-role.js";
import { sendWinBack, type WinBackDeps } from "./win-back.js";
import {
  claimWinBack,
  markWinBackSent,
  releaseWinBackClaim,
  winBackStatusFor,
} from "./win-back-store.js";

const DEFAULT_STARTUP_DELAY_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_INTERVAL_MS = DAY_MS;

/** Minimum visit count for a guest to qualify for lapse detection. */
const LAPSE_MIN_VISIT_COUNT = 3;

/** Safety cap on automatic win-back dispatches per venue per scan cycle (#12879). */
const DEFAULT_MAX_AUTO_WIN_BACK_PER_RUN = 25;

export interface AutoWinBackRunSummary {
  enabled: boolean;
  sent: number;
  skipped: number;
  cooldown: number;
  failed: number;
  unavailable: number;
}

/** Config using injected prisma client — qualification query lives here. */
export interface LapsedGuestMonitorPrismaConfig {
  prisma: PrismaClient;
  /** Publishes a venue's lapsing guests to live SSE clients (the app's live emitter). */
  emitLapsingGuests: LapsedGuestScanDeps["emitLapsingGuests"];
  /**
   * When provided, venues that explicitly opt in via `settings.autoWinBackEnabled`
   * automatically dispatch win-back messages (with opt-out, cooldown, and per-run caps).
   */
  notificationPort?: NotificationDispatcher;
  /** Maximum automatic win-back attempts per venue per scan (default 25). */
  maxAutoWinBackPerRun?: number;
  /** Injectable clock/store hooks for unit tests. */
  winBackDeps?: Partial<WinBackDeps>;
  startupDelayMs?: number;
  intervalMs?: number;
}

/** Legacy config using explicit callback functions. */
export interface LapsedGuestMonitorCallbackConfig {
  getVenueIds: () => Promise<string[]>;
  runScan: (venueId: string) => Promise<LapsingGuest[]>;
  startupDelayMs?: number;
  intervalMs?: number;
}

export type LapsedGuestMonitorConfig =
  LapsedGuestMonitorPrismaConfig | LapsedGuestMonitorCallbackConfig;

export interface LapsedGuestMonitor {
  start(log: FastifyBaseLogger): void;
  stop(): void;
}

function isPrismaConfig(
  config: LapsedGuestMonitorConfig
): config is LapsedGuestMonitorPrismaConfig {
  return "prisma" in config;
}

/**
 * Reads the guests eligible for lapse detection in a single venue.
 *
 * This runs with no HTTP request context, so `getCurrentVenueId()` always
 * resolves `null` and the per-call auto-wrap in `./venue-scoped-prisma.ts`
 * has no venue id to set (issue #5401). `guests` — and, via the nested
 * `reservations` select, `reservations` — are RLS-protected, so an unscoped
 * read here is default-deny (ADR-026 §4): zero rows, silently, rather than
 * an error.
 *
 * The cron already knows which venue it is scanning, so there is nothing to
 * escape: this opens its own explicit transaction and sets `app.venue_id` to
 * that venue as the transaction's FIRST statement, then runs the guest query
 * against the same `tx`. This is the identical pattern the request-path call
 * sites that manage their own transaction boundary already use
 * (`book-slot.ts`, `waitlist.ts`, `floor-plan.ts`, `reservation.ts`) — see
 * `../middleware/venue-context.ts` for why the `set_config(..., true)` and
 * the query it scopes must share one transaction.
 *
 * Correct under today's semantics AND under `FORCE ROW LEVEL SECURITY`: it
 * never depends on the connecting role owning the table (the reason the
 * bug in #5401 is latent rather than live today — see `getAllVenueIds`).
 *
 * Exported (not just used inline in `buildPrismaCallbacks` below) so it can
 * be exercised directly against a real Postgres instance in
 * `lapsed-guest-cron.rls.integration.test.ts`, which is the only way to
 * prove this actually reads each venue's rows under RLS rather than merely
 * not throwing.
 */
export function findGuestsForVenue(
  prisma: PrismaClient,
  venueId: string
): ReturnType<LapsedGuestScanDeps["findGuestsForScan"]> {
  return inVenueTransaction(prisma, venueId, async (tx) => {
    return tx.guest.findMany({
      where: {
        venueId,
        visitCount: { gte: LAPSE_MIN_VISIT_COUNT },
        lastVisit: { not: null },
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        communicationPreference: true,
        reservations: {
          where: { status: "COMPLETED" },
          select: { startTime: true },
          orderBy: { startTime: "asc" },
        },
      },
    });
  });
}

/**
 * Drops guests already booked to come back: "it's been a while" would be wrong for them. Matched
 * on contact details as well as the guest link, which a public widget booking does not carry.
 */
async function withoutUpcomingBooking<
  G extends { id: string; email: string | null; phone: string | null },
>(tx: Prisma.TransactionClient, venueId: string, guests: G[], now: Date): Promise<G[]> {
  const present = (values: (string | null)[]) => values.filter((v): v is string => Boolean(v));
  const upcoming = await tx.reservation.findMany({
    where: {
      venueId,
      status: { in: ["PENDING", "CONFIRMED"] },
      startTime: { gt: now },
      OR: [
        { guestId: { in: guests.map((g) => g.id) } },
        { guestEmail: { in: present(guests.map((g) => g.email)), mode: "insensitive" } },
        { guestPhone: { in: present(guests.map((g) => g.phone)) } },
      ],
    },
    select: { guestId: true, guestEmail: true, guestPhone: true },
  });
  const ids = new Set(present(upcoming.map((r) => r.guestId)));
  const emails = new Set(present(upcoming.map((r) => r.guestEmail)).map((e) => e.toLowerCase()));
  const phones = new Set(present(upcoming.map((r) => r.guestPhone)));
  return guests.filter(
    (g) =>
      !ids.has(g.id) &&
      !(g.email && emails.has(g.email.toLowerCase())) &&
      !(g.phone && phones.has(g.phone))
  );
}

/**
 * The guests, in the order given, with no win-back message since their last visit. A guest who
 * stays away stays lapsed, so without this they would be messaged after every cooldown (#14372).
 * An attempt that may have gone out counts as a message.
 */
async function notYetMessaged(
  tx: Prisma.TransactionClient,
  venueId: string,
  lapsing: readonly LapsingGuest[],
  now: Date
): Promise<string[]> {
  const messages = await winBackStatusFor(
    venueId,
    lapsing.map((g) => g.guestId),
    tx
  );
  return lapsing
    .filter((g) => {
      const status = messages.get(g.guestId);
      const last = status?.attemptedAt ?? status?.sentAt;
      return !last || last.getTime() < now.getTime() - g.daysSinceLastVisit * DAY_MS;
    })
    .map((g) => g.guestId);
}

/**
 * Automatically dispatches win-back notifications for a venue's lapsing guests
 * ONLY when `venue.settings.autoWinBackEnabled === true` (#12879).
 *
 * - Runs every DB read/write inside short venue-scoped transactions (`inVenueTransaction`)
 *   so RLS holds without ever holding a DB transaction open across outbound email/SMS calls.
 * - Enforces guest opt-outs (`unsubscribed`, `transactional_only`), the 7-day per-guest
 *   cooldown (`claimWinBack`), one message per lapse (`notYetMessaged`), and a per-run rate
 *   cap (`maxPerRun`).
 */
export async function dispatchAutoWinBacksForVenue(
  prisma: PrismaClient,
  venueId: string,
  lapsing: readonly LapsingGuest[],
  notificationPort: NotificationDispatcher,
  log?: FastifyBaseLogger,
  options: {
    maxPerRun?: number;
    winBackDeps?: Partial<WinBackDeps>;
  } = {}
): Promise<AutoWinBackRunSummary> {
  const summary: AutoWinBackRunSummary = {
    enabled: false,
    sent: 0,
    skipped: 0,
    cooldown: 0,
    failed: 0,
    unavailable: 0,
  };
  if (lapsing.length === 0) return summary;

  const maxPerRun = options.maxPerRun ?? DEFAULT_MAX_AUTO_WIN_BACK_PER_RUN;

  const now = options.winBackDeps?.now ?? (() => new Date());
  const loaded = await inVenueTransaction(prisma, venueId, async (tx) => {
    const venue = await tx.venue.findUnique({
      where: { id: venueId },
      select: { name: true, slug: true, settings: true },
    });
    const settings = (venue?.settings ?? null) as VenueSettings | null;
    if (!venue || settings?.autoWinBackEnabled !== true) {
      return null;
    }
    const candidateIds = await notYetMessaged(tx, venueId, lapsing, now());
    if (candidateIds.length === 0) return { venue, candidateIds, guests: [] };
    const guests = await tx.guest.findMany({
      where: { venueId, id: { in: candidateIds } },
      select: {
        id: true,
        venueId: true,
        name: true,
        email: true,
        phone: true,
        communicationPreference: true,
        unsubscribed: true,
        visitCount: true,
        noShowCount: true,
      },
    });
    return {
      venue,
      candidateIds,
      guests: await withoutUpcomingBooking(tx, venueId, guests, now()),
    };
  });

  if (!loaded) return summary;
  summary.enabled = true;

  const baseDeps: WinBackDeps = {
    claim: (vid, gid, now) =>
      inVenueTransaction(prisma, vid, (tx) => claimWinBack(vid, gid, now, tx)),
    markSent: (vid, gid, claimedAt, sentAt) =>
      inVenueTransaction(prisma, vid, (tx) => markWinBackSent(vid, gid, claimedAt, sentAt, tx)),
    release: (vid, gid, claimedAt, previousClaimedAt) =>
      inVenueTransaction(prisma, vid, (tx) =>
        releaseWinBackClaim(vid, gid, claimedAt, previousClaimedAt, tx)
      ),
    now,
    ...options.winBackDeps,
    venueSlug: loaded.venue.slug,
    log,
  };

  const byId = new Map(loaded.guests.map((g) => [g.id, g]));
  let attempted = 0;
  for (const id of loaded.candidateIds) {
    if (attempted >= maxPerRun) break;
    const row = byId.get(id);
    if (!row) continue;
    const guest: Guest = {
      id: row.id,
      venueId: row.venueId,
      name: row.name,
      email: row.email,
      phone: row.phone,
      notes: null,
      visitCount: row.visitCount,
      noShowCount: row.noShowCount,
      riskScore: "trusted",
      lifetimeSpend: null,
      lastVisit: null,
      tags: null,
      dietaryRestrictions: null,
      communicationPreference: row.communicationPreference,
      unsubscribed: row.unsubscribed,
      staffNotes: [],
      createdAt: "",
      updatedAt: "",
    };

    try {
      const outcome = await sendWinBack(guest, notificationPort, loaded.venue.name, baseDeps);
      summary[outcome.status] += 1;
      if (
        outcome.status === "sent" ||
        outcome.status === "failed" ||
        outcome.status === "unavailable"
      ) {
        attempted += 1;
      }
    } catch (err) {
      summary.failed += 1;
      attempted += 1;
      log?.error(
        { err, venueId, guestId: row.id },
        "auto win-back: unexpected error dispatching message"
      );
    }
  }

  return summary;
}

/**
 * Reads every venue id, for the per-venue cron loop below.
 *
 * A genuine cross-venue read: unlike `findGuestsForVenue`, it cannot be
 * venue-scoped by construction, because `venues`' RLS policy is keyed on each
 * row's OWN id (`20260919000000_enable_rls_venues`) and this query's entire
 * purpose is to discover those ids — no single `app.venue_id` makes it
 * correct. It therefore goes through ADR-026 §3's one escape hatch,
 * `app_cross_venue_venues()`
 * (`20260920000000_add_cross_venue_read_escape_hatch`): a `SECURITY DEFINER`
 * function admitted by a `SELECT`-only policy keyed on the transaction-local
 * marker the function sets and restores around its own `venues` scan.
 *
 * This replaced a bare `prisma.venue.findMany` that worked only because
 * Postgres skips RLS for a table's OWNER and this service connects as the
 * role that ran its migrations (#5369) — it returned zero rows, silently
 * turning the whole cron into a no-op, as soon as either
 * `FORCE ROW LEVEL SECURITY` landed or the service stopped connecting as the
 * owner. Through the hatch it is correct in all four combinations, proven
 * against real Postgres as a non-owner role under FORCE in
 * `../routes/rls-isolation.integration.test.ts`.
 *
 * `$queryRaw` (not a model delegate) is deliberate: Prisma cannot call a
 * set-returning function through a delegate. The read sits in its own
 * transaction whose first statement is `assumeAppRole`, because `$`-prefixed
 * methods pass through `./venue-scoped-prisma.ts` unwrapped and would
 * otherwise keep running as the table owner. The venue-group filter is left
 * `NULL` here: the cron scans every venue.
 *
 * Exported for the same reason `findGuestsForVenue` is: so the integration
 * suites can pin this behavior against a real Postgres instance.
 */
export async function getAllVenueIds(prisma: PrismaClient): Promise<string[]> {
  const venues = await prisma.$transaction(async (tx) => {
    await assumeAppRole(tx);
    return tx.$queryRaw<{ id: string }[]>`SELECT id FROM app_cross_venue_venues()`;
  });
  return venues.map((venue) => venue.id);
}

function buildPrismaCallbacks(
  config: LapsedGuestMonitorPrismaConfig,
  getLog: () => FastifyBaseLogger | undefined
): Pick<LapsedGuestMonitorCallbackConfig, "getVenueIds" | "runScan"> {
  const { prisma, emitLapsingGuests, notificationPort, maxAutoWinBackPerRun, winBackDeps } = config;
  return {
    getVenueIds: () => getAllVenueIds(prisma),
    runScan: async (venueId) => {
      const lapsing = await runLapsedGuestScan(venueId, {
        findGuestsForScan: (vid) => findGuestsForVenue(prisma, vid),
        emitLapsingGuests,
      });
      if (notificationPort && lapsing.length > 0) {
        const log = getLog();
        const result = await dispatchAutoWinBacksForVenue(
          prisma,
          venueId,
          lapsing,
          notificationPort,
          log,
          { maxPerRun: maxAutoWinBackPerRun, winBackDeps }
        );
        if (result.enabled && result.sent > 0) {
          log?.info(
            {
              venueId,
              sent: result.sent,
              skipped: result.skipped,
              cooldown: result.cooldown,
              failed: result.failed,
            },
            "lapsed guest scan: auto win-back dispatched"
          );
        }
      }
      return lapsing;
    },
  };
}

export function createLapsedGuestMonitor(config: LapsedGuestMonitorConfig): LapsedGuestMonitor {
  const { startupDelayMs = DEFAULT_STARTUP_DELAY_MS, intervalMs = DEFAULT_INTERVAL_MS } = config;
  let activeLog: FastifyBaseLogger | undefined;

  const { getVenueIds, runScan } = isPrismaConfig(config)
    ? buildPrismaCallbacks(config, () => activeLog)
    : config;

  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  let intervalHandle: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;

  return {
    start(log: FastifyBaseLogger): void {
      if (timeoutHandle !== null || intervalHandle !== null) return;
      activeLog = log;
      const scan = async () => {
        if (inFlight) return;
        inFlight = true;
        try {
          const venueIds = await getVenueIds();
          const results = await Promise.allSettled(venueIds.map((venueId) => runScan(venueId)));
          results.forEach((result, i) => {
            const venueId = venueIds[i];
            if (result.status === "rejected") {
              log.error({ venueId, err: result.reason }, "lapsed guest scan: venue error");
            } else if (result.value.length > 0) {
              log.info(
                { venueId, count: result.value.length },
                "lapsed guest scan: found lapsing guests"
              );
            }
          });
        } catch (err) {
          log.error({ err }, "lapsed guest scan: error");
        } finally {
          inFlight = false;
        }
      };

      timeoutHandle = setTimeout(() => {
        void scan();
        intervalHandle = setInterval(() => void scan(), intervalMs);
      }, startupDelayMs);
    },

    stop(): void {
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      if (intervalHandle !== null) {
        clearInterval(intervalHandle);
        intervalHandle = null;
      }
    },
  };
}
