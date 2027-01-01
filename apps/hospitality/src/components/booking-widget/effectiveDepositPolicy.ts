import type { DepositConfig } from "@mbe/types";
import { quoteDeposit } from "@mbe/cancellation-policy";

/** What to collect for a booking, and the part of it that is charged when the guest dines (#14805). */
export type EffectiveDepositPolicy = DepositConfig & { upgradeFeeCents?: number };

export interface EffectiveDepositPolicyParams {
  depositConfig: DepositConfig | null;
  venueSlug: string | undefined;
  stripePublishableKey: string | undefined;
  /**
   * The server's verdict for this booking, from the confirm response. It
   * covers a guest the venue requires a deposit from (e.g. repeat no-shows),
   * which the widget can neither see nor decide. `false` before confirm.
   */
  serverRequiresDeposit: boolean;
  /** Optional seat-selection upgrade fee in cents for the chosen table (#12876). */
  tableUpgradeFeeCents?: number | null;
  /** Party size, used when combining a per-person base deposit with a flat table upgrade fee. */
  partySize?: number;
  /** Venue currency code fallback when a table upgrade triggers payment on a deposits-off venue. */
  currency?: string;
}

/**
 * Derives the effective deposit config to collect for this booking.
 *
 * A payment applies when the venue's Stripe integration is configured
 * (venueSlug + publishable key present) AND at least one of:
 *   - the venue's general deposit policy is enabled,
 *   - the server says this booking needs one (e.g. risky guest override), or
 *   - the guest chose a table with a positive `tableUpgradeFeeCents` (#12876).
 *
 * When `tableUpgradeFeeCents > 0`, the returned config folds the upgrade fee
 * into the payable amount (adding it to the base deposit when the base applies,
 * or charging only the upgrade fee when the base policy is disabled), and names
 * it in `upgradeFeeCents` so the guest can be told that part is charged when they dine.
 */
export function effectiveDepositPolicy({
  depositConfig,
  venueSlug,
  stripePublishableKey,
  serverRequiresDeposit,
  tableUpgradeFeeCents,
  partySize = 1,
  currency,
}: EffectiveDepositPolicyParams): EffectiveDepositPolicy | null {
  if (!venueSlug || !stripePublishableKey) return null;

  const upgradeFeeCents = Math.max(0, tableUpgradeFeeCents ?? 0);
  const baseApplies = depositConfig !== null && (depositConfig.enabled || serverRequiresDeposit);

  if (!baseApplies && upgradeFeeCents <= 0) return null;

  if (upgradeFeeCents <= 0) {
    return depositConfig;
  }

  if (!baseApplies) {
    return {
      enabled: true,
      depositType: "flat",
      amountCents: upgradeFeeCents,
      upgradeFeeCents,
      currency: (depositConfig?.currency ?? currency ?? "usd").toLowerCase(),
      freeCancellationHours: depositConfig?.freeCancellationHours ?? null,
      lateCancellationFeePercent: depositConfig?.lateCancellationFeePercent ?? null,
      noShowFeePercent: depositConfig?.noShowFeePercent ?? null,
    };
  }

  const baseAmountCents = quoteDeposit(depositConfig, partySize);
  return {
    ...depositConfig,
    depositType: "flat",
    amountCents: baseAmountCents + upgradeFeeCents,
    upgradeFeeCents,
  };
}

/**
 * The config restated with what the opened intent actually authorizes. Whether
 * the base deposit applies depends on the guest record, so only the server knows
 * the amount (#15456). Unchanged until an intent exists, or when they agree.
 */
export function withChargedAmount(
  config: EffectiveDepositPolicy | null,
  partySize: number,
  chargedCents: number | null | undefined
): EffectiveDepositPolicy | null {
  if (!config || chargedCents == null || chargedCents === quoteDeposit(config, partySize)) {
    return config;
  }
  return { ...config, depositType: "flat", amountCents: chargedCents };
}

/**
 * Provisional deposit-required guess used before the server's verdict is
 * known — e.g. right after the venue's deposit config is fetched, pre-confirm,
 * or after choosing a table with an upgrade fee. Delegates to
 * `effectiveDepositPolicy` with `serverRequiresDeposit: false` so it can never
 * independently drift from the final verdict.
 */
export function provisionalDepositRequired(
  depositConfig: DepositConfig | null,
  venueSlug: string | undefined,
  stripePublishableKey: string | undefined,
  tableUpgradeFeeCents?: number | null
): boolean {
  return (
    effectiveDepositPolicy({
      depositConfig,
      venueSlug,
      stripePublishableKey,
      serverRequiresDeposit: false,
      tableUpgradeFeeCents,
    }) !== null
  );
}
