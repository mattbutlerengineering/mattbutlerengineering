import type { FastifyBaseLogger } from "fastify";
import { prisma } from "./database.js";
import {
  GEN_MAX_OUTPUT_TOKENS,
  GEN_PROVIDER,
  cacheTokens,
  genPricingFor,
  type GenProviderId,
} from "../lib/gen-config.js";

/**
 * Two-level daily spend ceiling for `/api/gen/*` routes (#7234, #12946):
 *
 * 1. Per-venue daily cap (`gen_scoped_spend_windows`, scope = 'venue'): prevents
 *    one busy venue from 503-ing other venues on the platform.
 * 2. Higher global platform circuit breaker (`gen_spend_windows`, one row per UTC
 *    day): bounds aggregate billing across all venues and unscoped routes.
 *
 * Both are persisted in Postgres rather than in-process so multi-instance
 * deployments share one consistent budget counter.
 */

/**
 * Global platform circuit breaker default when `GEN_DAILY_CEILING_USD` is unset
 * or unparseable ($0.50/day ~= $15/month). Adjust via env var.
 */
export const GEN_DAILY_CEILING_DEFAULT_USD = 0.5;

/**
 * Per-venue daily cap default when `GEN_VENUE_DAILY_CEILING_USD` is unset or
 * unparseable ($0.25/venue/day per hospitality-bot PRD FR-7).
 */
export const GEN_VENUE_DAILY_CEILING_DEFAULT_USD = 0.25;

/**
 * Per-venue daily cap default for unauthenticated public Guest Concierge traffic
 * when `GEN_GUEST_VENUE_DAILY_CEILING_USD` is unset ($0.15/venue/day, #12949).
 */
export const GEN_GUEST_VENUE_DAILY_CEILING_DEFAULT_USD = 0.15;

/** Parses an env ceiling value; anything but a finite number >= 0 yields `fallback`. */
function resolveCeilingUsd(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Parses the global ceiling env value; anything but a finite number >= 0 yields the default. */
export function resolveGenDailyCeilingUsd(raw: string | undefined): number {
  return resolveCeilingUsd(raw, GEN_DAILY_CEILING_DEFAULT_USD);
}

export function getGenDailyCeilingUsd(): number {
  return resolveGenDailyCeilingUsd(process.env.GEN_DAILY_CEILING_USD);
}

/** Parses the per-venue daily ceiling env value; invalid/unset yields the default ($0.25). */
export function resolveGenVenueDailyCeilingUsd(raw: string | undefined): number {
  return resolveCeilingUsd(raw, GEN_VENUE_DAILY_CEILING_DEFAULT_USD);
}

export function getGenVenueDailyCeilingUsd(): number {
  return resolveGenVenueDailyCeilingUsd(process.env.GEN_VENUE_DAILY_CEILING_USD);
}

/** Parses the per-venue guest daily ceiling env value; invalid/unset yields the default ($0.15). */
export function resolveGenGuestVenueDailyCeilingUsd(raw: string | undefined): number {
  return resolveCeilingUsd(raw, GEN_GUEST_VENUE_DAILY_CEILING_DEFAULT_USD);
}

export function getGenGuestVenueDailyCeilingUsd(): number {
  return resolveGenGuestVenueDailyCeilingUsd(process.env.GEN_GUEST_VENUE_DAILY_CEILING_USD);
}

/**
 * Actual cost of one generation in micro-USD, from the reported token counts.
 * `inputTokens` includes cached tokens, so fresh input is the remainder after
 * cache reads and writes; cache reads bill at a tenth of base input.
 */
export function genCostMicroUsd(
  usage: Parameters<typeof cacheTokens>[0],
  providerMetadata: unknown,
  provider: GenProviderId = GEN_PROVIDER
): number {
  const { read, write } = cacheTokens(usage, providerMetadata);
  const pricing = genPricingFor(provider);
  const fresh = Math.max(0, (usage.inputTokens ?? 0) - read - write);
  const usd =
    (fresh * pricing.input +
      read * pricing.cacheRead +
      write * pricing.cacheWrite +
      (usage.outputTokens ?? 0) * pricing.output) /
    1_000_000;
  return Math.round(usd * 1_000_000);
}

function windowDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function secondsUntilNextWindow(now: Date = new Date()): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

export interface GenSpend {
  readonly generations: number;
  readonly costMicroUsd: number;
}

export async function getGenSpendToday(now: Date = new Date()): Promise<GenSpend> {
  const rows = await prisma.$queryRaw<
    Array<{ generations: number; cost_micro_usd: bigint | number }>
  >`SELECT generations, cost_micro_usd FROM gen_spend_windows WHERE window_date = ${windowDate(now)}::date`;
  const row = rows?.[0];
  if (!row) return { generations: 0, costMicroUsd: 0 };
  return { generations: Number(row.generations), costMicroUsd: Number(row.cost_micro_usd) };
}

/** Reads today's accumulated generation spend for a single venue (#12946). */
export async function getGenVenueSpendToday(
  venueId: string,
  now: Date = new Date()
): Promise<GenSpend> {
  const rows = await prisma.$queryRaw<
    Array<{ generations: number; cost_micro_usd: bigint | number }>
  >`SELECT generations, cost_micro_usd FROM gen_scoped_spend_windows WHERE scope = 'venue' AND scope_key = ${venueId} AND window_date = ${windowDate(now)}::date`;
  const row = rows?.[0];
  if (!row) return { generations: 0, costMicroUsd: 0 };
  return { generations: Number(row.generations), costMicroUsd: Number(row.cost_micro_usd) };
}

/** Adds one generation's actual cost to today's global window in a single atomic upsert. */
export async function recordGenSpend(costMicroUsd: number, now: Date = new Date()): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO gen_spend_windows (window_date, generations, cost_micro_usd)
    VALUES (${windowDate(now)}::date, 1, ${costMicroUsd})
    ON CONFLICT (window_date) DO UPDATE
    SET generations = gen_spend_windows.generations + 1,
        cost_micro_usd = gen_spend_windows.cost_micro_usd + EXCLUDED.cost_micro_usd`;
}

/** Adds one generation's actual cost to today's per-venue window in a single atomic upsert. */
export async function recordGenVenueSpend(
  venueId: string,
  costMicroUsd: number,
  now: Date = new Date()
): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO gen_scoped_spend_windows (scope, scope_key, window_date, generations, cost_micro_usd, updated_at)
    VALUES ('venue', ${venueId}, ${windowDate(now)}::date, 1, ${costMicroUsd}, NOW())
    ON CONFLICT (scope, scope_key, window_date) DO UPDATE
    SET generations = gen_scoped_spend_windows.generations + 1,
        cost_micro_usd = gen_scoped_spend_windows.cost_micro_usd + EXCLUDED.cost_micro_usd,
        updated_at = NOW()`;
}

/** Reads today's accumulated public guest concierge spend for a single venue (#12949). */
export async function getGenGuestVenueSpendToday(
  venueId: string,
  now: Date = new Date()
): Promise<GenSpend> {
  const rows = await prisma.$queryRaw<
    Array<{ generations: number; cost_micro_usd: bigint | number }>
  >`SELECT generations, cost_micro_usd FROM gen_scoped_spend_windows WHERE scope = 'guest_venue' AND scope_key = ${venueId} AND window_date = ${windowDate(now)}::date`;
  const row = rows?.[0];
  if (!row) return { generations: 0, costMicroUsd: 0 };
  return { generations: Number(row.generations), costMicroUsd: Number(row.cost_micro_usd) };
}

/** Adds one guest bot turn's cost to today's per-venue guest window in a single atomic upsert. */
export async function recordGenGuestVenueSpend(
  venueId: string,
  costMicroUsd: number,
  now: Date = new Date()
): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO gen_scoped_spend_windows (scope, scope_key, window_date, generations, cost_micro_usd, updated_at)
    VALUES ('guest_venue', ${venueId}, ${windowDate(now)}::date, 1, ${costMicroUsd}, NOW())
    ON CONFLICT (scope, scope_key, window_date) DO UPDATE
    SET generations = gen_scoped_spend_windows.generations + 1,
        cost_micro_usd = gen_scoped_spend_windows.cost_micro_usd + EXCLUDED.cost_micro_usd,
        updated_at = NOW()`;
}

/**
 * Records public guest bot spend and updates shared write-health tracking so
 * persistent DB write failures latch `isSpendTrackingDegraded()` and fail closed.
 */
export async function trackGenGuestVenueSpend(
  venueId: string,
  costMicroUsd: number,
  log: Pick<FastifyBaseLogger, "error">
): Promise<void> {
  try {
    await recordGenSpend(costMicroUsd);
    await recordGenGuestVenueSpend(venueId, costMicroUsd);
    consecutiveWriteFailures = 0;
    lastProbeAt = 0;
  } catch (err) {
    consecutiveWriteFailures++;
    log.error(
      { err, venueId, consecutiveWriteFailures },
      "guest bot spend ceiling: failed to record usage"
    );
  }
}

/**
 * Worst-case charge for a generation that failed before `onFinish` reported
 * usage: the full output cap. Failed runs (including the by-design `length`
 * truncation) still consume tokens, and would otherwise be invisible.
 */
export function failedGenCostMicroUsd(provider: GenProviderId = GEN_PROVIDER): number {
  return Math.round(GEN_MAX_OUTPUT_TOKENS * genPricingFor(provider).output);
}

/** Consecutive usage-write failures after which the guard refuses instead of going blind. */
export const GEN_WRITE_FAILURE_LIMIT = 3;
let consecutiveWriteFailures = 0;

/**
 * While degraded, one request per this interval is let through as a probe; its
 * write heals or re-latches. 5 min keeps a permanent write outage near the
 * default daily ceiling. The worst case is the output cap, about $0.002 a probe.
 * Known limit: probe state is per instance, so N instances multiply this by N.
 */
export const GEN_DEGRADED_PROBE_MS = 300_000;
let lastProbeAt = 0;

export function isSpendTrackingDegraded(now: number = Date.now()): boolean {
  if (consecutiveWriteFailures < GEN_WRITE_FAILURE_LIMIT) return false;
  if (lastProbeAt === 0) lastProbeAt = now;
  if (now - lastProbeAt < GEN_DEGRADED_PROBE_MS) return true;
  lastProbeAt = now;
  return false;
}

export function resetSpendTrackingForTests(): void {
  consecutiveWriteFailures = 0;
  lastProbeAt = 0;
}

/**
 * Records usage (global + per-venue when `venueId` is present) and tracks write
 * health. A persistent write failure would stop the counter rising and silently
 * disable the ceiling, so past the limit the route refuses (reads already fail
 * closed; writes must too).
 */
export async function trackGenSpend(
  costMicroUsd: number,
  log: Pick<FastifyBaseLogger, "error">,
  venueId?: string
): Promise<void> {
  try {
    await recordGenSpend(costMicroUsd);
    if (venueId) {
      await recordGenVenueSpend(venueId, costMicroUsd);
    }
    consecutiveWriteFailures = 0;
    lastProbeAt = 0;
  } catch (err) {
    consecutiveWriteFailures++;
    log.error({ err, consecutiveWriteFailures }, "gen spend ceiling: failed to record usage");
  }
}
