import { createHmac, randomBytes } from "node:crypto";
import { prisma } from "./database.js";

/**
 * Lost Demand Ledger recording (#9484): counts each public availability search
 * that found no slot, keyed by venue, date, requested minute and party size.
 *
 * Privacy: the ledger stores COUNTS ONLY. De-duplication and bot limiting need to
 * tell guests apart, so they use an HMAC of the session id (or ip + user agent)
 * under a random per-process salt. That hash lives only in this process's memory
 * with a TTL; it is never persisted, logged or returned, and a restart discards it.
 */

/** `requestedMinute` for a search that named no time: the whole day had no slot. */
export const ANY_TIME_MINUTE = -1;

const MINUTES_PER_DAY = 24 * 60;

/** One guest repeating the same search inside this window counts once. */
const DEDUPE_TTL_MS = 30 * 60 * 1000;
/** A client may add at most this many distinct no-slot searches per window; more is bot-like. */
const RATE_LIMIT_MAX_DISTINCT = 20;
/**
 * One IP may add at most this many per window whatever session id or user agent it sends,
 * so rotating those cannot reset the bot limit. Higher than the per-client cap for shared NAT.
 */
const RATE_LIMIT_MAX_DISTINCT_PER_IP = 60;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
/** Hard cap on in-memory entries; at the cap we stop counting rather than grow. */
const MAX_TRACKED_ENTRIES = 50_000;

/** Why a no-slot search found nothing (#9621). Precedence is `limitingReason`'s. */
export type LimitingReason = "pacing" | "tables" | "hours" | "closure";

/**
 * Whether an exact-time miss had an open alternative inside the guest's
 * acceptable window or was a complete miss with no acceptable slot (#13119).
 */
export type MissOutcome = "alternative" | "complete_miss";

export interface NoSlotSearchKey {
  venueId: string;
  /** YYYY-MM-DD */
  date: string;
  requestedMinute: number;
  partySize: number;
  /** Absent only for callers that cannot tell; the row's reason counters then stay untouched. */
  reason?: LimitingReason;
  /** Absent only for callers that cannot tell; the row's outcome counters then stay untouched. */
  outcome?: MissOutcome;
}

/** The engine's refusal of one seating the venue does run that day. */
export interface SeatingRefusal {
  /** Minutes past the service day's midnight. */
  minute: number;
  reason: "pacing" | "tables";
}

/**
 * The first blocking reason of a no-slot search, by fixed precedence:
 * `closure` (the date is closed) > `hours` (no online seating at the requested
 * minute, or none that day) > the engine's refusal of that seating, `tables`
 * (no suitable free table) before `pacing`. An any-time search has no single
 * seating, so it takes `tables` when any seating lacked a table, else `pacing`.
 */
export function limitingReason(input: {
  requestedMinute: number;
  closure?: boolean;
  hasSeatings: boolean;
  refusals: readonly SeatingRefusal[];
}): LimitingReason {
  const { requestedMinute, refusals } = input;
  if (input.closure) return "closure";
  if (!input.hasSeatings) return "hours";
  if (requestedMinute === ANY_TIME_MINUTE) {
    if (refusals.some((r) => r.reason === "tables")) return "tables";
    return refusals.length > 0 ? "pacing" : "hours";
  }
  // The asked time is a clock time; a seating after midnight counts on from the service day's start.
  const atMinute = refusals.filter(
    (r) => r.minute === requestedMinute || r.minute === requestedMinute + MINUTES_PER_DAY
  );
  if (atMinute.some((r) => r.reason === "tables")) return "tables";
  return atMinute[0]?.reason ?? "hours";
}

/** Request signals used only to derive an in-memory hash; never stored. */
export interface ClientSignals {
  sessionId?: string;
  ip: string;
  userAgent?: string;
}

export interface NoSlotSearchStore {
  increment(key: NoSlotSearchKey): Promise<void>;
}

export type RecordOutcome = "recorded" | "duplicate" | "rate-limited" | "failed";

export interface LostDemandLogger {
  warn: (obj: object, msg: string) => void;
}

interface LostDemandDeps {
  store: NoSlotSearchStore;
  now?: () => number;
  salt?: Buffer;
  logger?: LostDemandLogger;
}

interface RateWindow {
  windowStart: number;
  distinct: number;
}

function pruneExpired(
  seen: Map<string, number>,
  windows: Map<string, RateWindow>,
  now: number
): void {
  for (const [key, expiresAt] of seen) if (expiresAt <= now) seen.delete(key);
  for (const [key, win] of windows) {
    if (now - win.windowStart >= RATE_LIMIT_WINDOW_MS) windows.delete(key);
  }
}

export function createLostDemandService(deps: LostDemandDeps) {
  const { store, logger } = deps;
  const now = deps.now ?? Date.now;
  const salt = deps.salt ?? randomBytes(32);
  const seen = new Map<string, number>();
  const windows = new Map<string, RateWindow>();

  const hash = (...parts: string[]): string =>
    createHmac("sha256", salt).update(parts.join("\u0000")).digest("hex");

  function clientHash(client: ClientSignals): string {
    return client.sessionId
      ? hash("session", client.sessionId)
      : hash("anon", client.ip, client.userAgent ?? "");
  }

  function readWindow(key: string, at: number): RateWindow {
    const current = windows.get(key);
    return current && at - current.windowStart < RATE_LIMIT_WINDOW_MS
      ? current
      : { windowStart: at, distinct: 0 };
  }

  /** True when both client and IP windows may add another distinct search; bumps both atomically. */
  function admitPair(client: string, ipKey: string, at: number): boolean {
    const clientWin = readWindow(client, at);
    const ipWin = readWindow(ipKey, at);
    if (
      clientWin.distinct >= RATE_LIMIT_MAX_DISTINCT ||
      ipWin.distinct >= RATE_LIMIT_MAX_DISTINCT_PER_IP
    ) {
      return false;
    }
    windows.set(client, { ...clientWin, distinct: clientWin.distinct + 1 });
    windows.set(ipKey, { ...ipWin, distinct: ipWin.distinct + 1 });
    return true;
  }

  async function recordNoSlotSearch(
    search: NoSlotSearchKey,
    signals: ClientSignals,
    log: LostDemandLogger | undefined = logger
  ): Promise<RecordOutcome> {
    let dedupeKey: string | undefined;
    let dedupeExpiresAt: number | undefined;
    try {
      const at = now();
      if (seen.size + windows.size >= MAX_TRACKED_ENTRIES) pruneExpired(seen, windows, at);
      if (seen.size + windows.size >= MAX_TRACKED_ENTRIES) return "rate-limited";

      const client = clientHash(signals);
      const key = hash(
        client,
        search.venueId,
        search.date,
        String(search.requestedMinute),
        String(search.partySize)
      );
      const expiresAt = seen.get(key);
      if (expiresAt !== undefined && expiresAt > at) return "duplicate";
      if (!admitPair(client, hash("ip", signals.ip), at)) {
        return "rate-limited";
      }

      dedupeKey = key;
      dedupeExpiresAt = at + DEDUPE_TTL_MS;
      seen.set(dedupeKey, dedupeExpiresAt);
      await store.increment({
        venueId: search.venueId,
        date: search.date,
        requestedMinute: search.requestedMinute,
        partySize: search.partySize,
        ...(search.reason ? { reason: search.reason } : {}),
        ...(search.outcome ? { outcome: search.outcome } : {}),
      });
      return "recorded";
    } catch (error) {
      if (dedupeKey !== undefined && seen.get(dedupeKey) === dedupeExpiresAt) {
        seen.delete(dedupeKey);
      }
      log?.warn({ err: error, venueId: search.venueId }, "lost-demand: recording failed");
      return "failed";
    }
  }

  return { recordNoSlotSearch };
}

export type LostDemandService = ReturnType<typeof createLostDemandService>;

/** Counter upsert: bounded storage, one row per key regardless of search volume. */
const prismaNoSlotSearchStore: NoSlotSearchStore = {
  async increment({ venueId, date, requestedMinute, partySize, reason, outcome }) {
    const day = new Date(`${date}T00:00:00.000Z`);
    const byReason = reason ? ({ [`${reason}Searches`]: { increment: 1 } } as const) : {};
    const createByReason = reason ? { [`${reason}Searches`]: 1 } : {};
    const outcomeField =
      outcome === "alternative"
        ? "alternativeSearches"
        : outcome === "complete_miss"
          ? "completeMissSearches"
          : null;
    const byOutcome = outcomeField ? { [outcomeField]: { increment: 1 } } : {};
    const createByOutcome = outcomeField ? { [outcomeField]: 1 } : {};
    await prisma.noSlotSearch.upsert({
      where: {
        venueId_date_requestedMinute_partySize: { venueId, date: day, requestedMinute, partySize },
      },
      create: {
        venueId,
        date: day,
        requestedMinute,
        partySize,
        searches: 1,
        ...createByReason,
        ...createByOutcome,
      },
      update: { searches: { increment: 1 }, ...byReason, ...byOutcome },
    });
  },
};

export const lostDemandService: LostDemandService = createLostDemandService({
  store: prismaNoSlotSearchStore,
});
