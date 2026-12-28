import { inferGuestUsualTableId } from "@mbe/availability";
import type { Reservation } from "@mbe/types";
import { createQueryHook } from "./create-query-hook.js";

// Not the bookings key: live updates patch every list cached under that one.
const GUEST_VISITS_QUERY_KEY = "guestVisits";
/** The API's largest page; one guest's visits read newest first. */
const RECENT_VISITS = 100;

const useGuestVisits = createQueryHook<Reservation[], { venueId: string; guestId?: string }>({
  key: GUEST_VISITS_QUERY_KEY,
  fetcher: async (params, api) => {
    const { data } = await api.reservations.list({
      venueId: params!.venueId,
      guestId: params!.guestId!,
      status: "COMPLETED",
      limit: RECENT_VISITS,
    });
    return data;
  },
  getEnabled: (params) => !!params?.venueId && !!params.guestId,
});

/** The table a picked guest has finished the most visits at; null until known, or when none. */
export function useGuestUsualTable(venueId: string, guestId: string | undefined): string | null {
  const { data } = useGuestVisits({ venueId, ...(guestId ? { guestId } : {}) });
  return inferGuestUsualTableId(data);
}
