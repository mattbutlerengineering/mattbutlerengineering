import { prisma } from "./database.js";

/**
 * Per-onboarding spend ceiling for the gen onboarding route (#9476, #12946).
 *
 * No venue exists before Launch, so onboarding spend is keyed by user id inside
 * Postgres (`gen_scoped_spend_windows`, scope = 'onboarding', one UTC day window
 * per user) — removing process-local Map state so multi-instance deployments
 * enforce one consistent ceiling per user.
 */

/** $0.05 is roughly 10+ turns at the cheap model's price (one turn is a few thousand tokens). */
export const GEN_ONBOARDING_CEILING_DEFAULT_USD = 0.05;

export function resolveOnboardingCeilingUsd(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return GEN_ONBOARDING_CEILING_DEFAULT_USD;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : GEN_ONBOARDING_CEILING_DEFAULT_USD;
}

export function getOnboardingCeilingMicroUsd(): number {
  return Math.round(
    resolveOnboardingCeilingUsd(process.env.GEN_ONBOARDING_CEILING_USD) * 1_000_000
  );
}

function windowDate(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

async function getOnboardingSpendMicroUsd(userId: string, now: number): Promise<number> {
  const rows = await prisma.$queryRaw<
    Array<{ cost_micro_usd: bigint | number }>
  >`SELECT cost_micro_usd FROM gen_scoped_spend_windows WHERE scope = 'onboarding' AND scope_key = ${userId} AND window_date = ${windowDate(now)}::date`;
  const row = rows?.[0];
  return row ? Number(row.cost_micro_usd) : 0;
}

export async function isOnboardingCeilingReached(
  userId: string,
  ceilingMicroUsd: number,
  now: number = Date.now()
): Promise<boolean> {
  const spent = await getOnboardingSpendMicroUsd(userId, now);
  return spent >= ceilingMicroUsd;
}

/**
 * Atomically adjusts today's onboarding spend for `userId` in Postgres.
 * Negative deltas (settling a preflight reservation against actual cost) clamp at zero.
 */
export async function addOnboardingSpend(
  userId: string,
  microUsd: number,
  now: number = Date.now()
): Promise<void> {
  const initialCost = Math.max(0, microUsd);
  const generationDelta = microUsd > 0 ? 1 : 0;
  await prisma.$executeRaw`
    INSERT INTO gen_scoped_spend_windows (scope, scope_key, window_date, generations, cost_micro_usd, updated_at)
    VALUES ('onboarding', ${userId}, ${windowDate(now)}::date, ${generationDelta}, ${initialCost}, NOW())
    ON CONFLICT (scope, scope_key, window_date) DO UPDATE
    SET generations = gen_scoped_spend_windows.generations + EXCLUDED.generations,
        cost_micro_usd = GREATEST(0, gen_scoped_spend_windows.cost_micro_usd + ${microUsd}),
        updated_at = NOW()`;
}
