import type { DailyBookingMetricsBody } from "@mbe/types";
import { createQueryHook } from "./create-query-hook.js";

export interface UseBookingChannelsParams {
  venueId: string;
}

/** Today's bookings by channel, "today" being the venue's own service date. */
export const useBookingChannels = createQueryHook<
  DailyBookingMetricsBody | null,
  UseBookingChannelsParams
>({
  key: "booking-channels",
  fetcher: async (params, api) => {
    if (!params) return null;
    return api.reservations.getBookingChannels({ venueId: params.venueId });
  },
  getEnabled: (params) => Boolean(params?.venueId),
});
