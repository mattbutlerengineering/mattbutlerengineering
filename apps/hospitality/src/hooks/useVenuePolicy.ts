/**
 * Fetches the venue cancellation policy for use in a cancel dialog — the staff
 * timeline dialog and the guest self-service manage-reservation page.
 *
 * Uses the public `/public/v1/venues/:slug` endpoint (same source as the booking
 * widget) which is the only API surface that exposes deposit/policy fields. No
 * auth required, so this uses `usePublicApiClient` rather than the authenticated
 * client — the guest manage-reservation page renders with no `AuthProvider`
 * nearby, and the staff dashboard's own session token would be wasted on a
 * request that never checks it.
 */
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { reportHandledError } from "@mbe/sentry/react";
import { ApiClientError } from "@mbe/api-client";
import { usePublicApiClient } from "./usePublicApiClient.js";
import type { CancellationPolicy } from "@mbe/cancellation-policy";
import type { DepositType, VenueTheme } from "@mbe/types";

const VENUE_POLICY_QUERY_KEY = "venue-policy" as const;

interface VenuePolicyResult {
  policy: CancellationPolicy | null;
  /** Policy window/fee percentages even when deposits are currently disabled (for already-paid bookings). */
  cancellationTerms?: Pick<
    CancellationPolicy,
    "freeCancellationHours" | "lateCancellationFeePercent" | "noShowFeePercent"
  > | null;
  /** Whether the configured deposit amount is flat or per person. */
  depositType?: DepositType | null;
  /** The venue's currency, read from the same fetch — lets a caller format a fee without a second request. */
  currencyCode: string | null;
  /** Brand Match palette from the same fetch, or null when stock rialto applies (#12872). */
  theme?: VenueTheme | null;
}

const NO_POLICY: VenuePolicyResult = {
  policy: null,
  cancellationTerms: null,
  depositType: null,
  currencyCode: null,
  theme: null,
};

/**
 * Returns the cancellation policy for a venue by slug.
 * Returns `policy: null` when no deposit is enabled or policy fields are absent;
 * `cancellationTerms` is still returned for already-paid bookings.
 * `isUnknown` is a policy not read (yet), which is not the same as none: `refetch` asks again.
 */
export function useVenuePolicy(slug: string | undefined): VenuePolicyResult & {
  /** The first read only: asking again after a failure is `isUnknown`, not loading. */
  isLoading: boolean;
  isUnknown: boolean;
  refetch: () => void;
} {
  const api = usePublicApiClient();

  const query = useQuery({
    queryKey: [VENUE_POLICY_QUERY_KEY, slug],
    queryFn: async (): Promise<VenuePolicyResult> => {
      if (!slug) return NO_POLICY;
      try {
        const config = await api.venues.getPublicConfig(slug);
        const { deposit } = config;
        const cancellationTerms = {
          freeCancellationHours: deposit.freeCancellationHours,
          lateCancellationFeePercent: deposit.lateCancellationFeePercent,
          noShowFeePercent: deposit.noShowFeePercent,
        };
        if (!deposit.enabled || deposit.amountCents == null) {
          return {
            policy: null,
            cancellationTerms,
            depositType: null,
            currencyCode: config.currencyCode,
            theme: config.theme ?? null,
          };
        }
        return {
          policy: {
            depositAmountCents: deposit.amountCents,
            ...cancellationTerms,
          },
          cancellationTerms,
          depositType: deposit.depositType,
          currencyCode: config.currencyCode,
          theme: config.theme ?? null,
        };
      } catch (error) {
        // An unknown slug is a guest typo or stale link, not a fault (#10945).
        if (error instanceof ApiClientError && error.statusCode === 404) return NO_POLICY;
        throw error;
      }
    },
    enabled: !!slug,
    retry: false,
    staleTime: 5 * 60 * 1000, // 5 minutes — policy rarely changes during a shift
  });

  const { error } = query;
  useEffect(() => {
    if (error) reportHandledError(error, "venue-policy");
  }, [error]);

  return {
    policy: query.data?.policy ?? null,
    cancellationTerms: query.data?.cancellationTerms ?? null,
    depositType: query.data?.depositType ?? null,
    currencyCode: query.data?.currencyCode ?? null,
    theme: query.data?.theme ?? null,
    isLoading: query.isLoading && query.errorUpdateCount === 0,
    isUnknown: !!slug && query.data === undefined,
    refetch: () => void query.refetch(),
  };
}
