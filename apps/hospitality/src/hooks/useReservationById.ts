import type { Reservation } from "@mbe/types";
import { createQueryHook } from "./create-query-hook.js";
import { RESERVATIONS_QUERY_KEY } from "./useReservations.js";

/**
 * One booking as it stands now, read through the venue-scoped `GET /api/v1/reservations/:id`
 * (another venue's id answers 404, same as a missing one). Keyed under the reservations key, so
 * every reservation write invalidates it too.
 */
const useReservationByIdQuery = createQueryHook<Reservation, { reservationId: string }>({
  key: RESERVATIONS_QUERY_KEY,
  fetcher: (params, api) => api.reservations.get(params!.reservationId),
  getEnabled: (params) => !!params?.reservationId,
});

export function useReservationById(reservationId: string | null | undefined) {
  return useReservationByIdQuery(reservationId ? { reservationId } : undefined);
}
