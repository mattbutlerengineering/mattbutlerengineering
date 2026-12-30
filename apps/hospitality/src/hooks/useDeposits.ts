import type { Deposit, DepositStatusView, OwedRefund } from "@mbe/types";
import type { CreateDepositRequest } from "@mbe/api-client";
import { createQueryHook } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";
import { RESERVATIONS_QUERY_KEY } from "./useReservations.js";

export const DEPOSITS_QUERY_KEY = "deposits" as const;

/* ── useDepositByReservation ───────────────────────────── */

/**
 * Operator visibility (#5725 item 1): reads a reservation's deposit status
 * through the venue-member `GET /api/v1/reservations/:id/deposit-status` route
 * (#9558; the admin `/deposits` route would refuse a non-admin host), or `null`
 * when the reservation has none yet (a normal state, not an error). The section
 * only renders status, amount, currency and post-capture refunds, all of which
 * the narrow view carries.
 */
const useDepositByReservationQuery = createQueryHook<
  DepositStatusView | null,
  { reservationId: string | null | undefined }
>({
  key: DEPOSITS_QUERY_KEY,
  fetcher: (params, api) => api.deposits.getStatusByReservation(params!.reservationId!),
  getEnabled: (params) => !!params?.reservationId,
});

export function useDepositByReservation(reservationId: string | null | undefined) {
  return useDepositByReservationQuery({ reservationId });
}

/* ── useRetryDepositRefund mutation ──────────────────── */

/**
 * Sends again a refund the guest's bank returned (#15129). The status view carries no deposit id,
 * so this admin action looks it up first.
 */
export const useRetryDepositRefund = createMutationHook<{ reservationId: string }, Deposit | null>({
  invalidateKeys: [RESERVATIONS_QUERY_KEY, DEPOSITS_QUERY_KEY],
  conflictKeys: [RESERVATIONS_QUERY_KEY, DEPOSITS_QUERY_KEY],
  mutationFn: async (api, { reservationId }) => {
    const deposit = await api.deposits.getByReservation(reservationId);
    return deposit && api.deposits.retryRefund(deposit.id);
  },
});

/* ── useSettleDepositRefund mutation ─────────────────── */

/** Records that the venue gave the guest that refund outside Stripe, for example in cash (#15136). */
export const useSettleDepositRefund = createMutationHook<
  { reservationId: string; refundOwedCents: number },
  Deposit | null
>({
  invalidateKeys: [RESERVATIONS_QUERY_KEY, DEPOSITS_QUERY_KEY],
  conflictKeys: [RESERVATIONS_QUERY_KEY, DEPOSITS_QUERY_KEY],
  mutationFn: async (api, { reservationId, refundOwedCents }) => {
    const deposit = await api.deposits.getByReservation(reservationId);
    return deposit && api.deposits.settleRefund(deposit.id, refundOwedCents);
  },
});

/* ── useOwedRefunds ──────────────────────────────────── */

const useOwedRefundsQuery = createQueryHook<OwedRefund[], { owedAtVenue: string | null }>({
  key: DEPOSITS_QUERY_KEY,
  fetcher: (params, api) => api.deposits.listOwedRefunds(params!.owedAtVenue!),
  getEnabled: (params) => !!params?.owedAtVenue,
});

/** The venue's bookings whose guest is still owed a deposit refund (#15137). */
export const useOwedRefunds = (venueId: string | null) =>
  useOwedRefundsQuery({ owedAtVenue: venueId });

/* ── useCreateDeposit mutation ───────────────────────── */

/**
 * Collect (create) a deposit for a reservation through the typed `api.deposits`
 * resource, then invalidate the timeline's reservation query AND the deposit
 * read query above, so sibling views (the timeline grid, staff dialogs) and
 * `useDepositByReservation` itself re-read and surface the new deposit — the
 * same cache-invalidation contract every other timeline write follows.
 */
export const useCreateDeposit = createMutationHook<CreateDepositRequest, Deposit>({
  invalidateKeys: [RESERVATIONS_QUERY_KEY, DEPOSITS_QUERY_KEY],
  mutationFn: (api, data) => api.deposits.create(data),
});
