import { useQuery } from "@tanstack/react-query";
import type { DailyBookingMetricsBody } from "@mbe/types";
import { useApiClient } from "./useApiClient.js";

export const BOOKING_CHANNELS_REFRESH_MS = 60_000;

export interface UseBookingChannelsParams {
  venueId: string;
}

/**
 * Today's bookings by channel, "today" being the venue's own service date. Polled: the
 * dashboard stays open all service, and no live event invalidates these counts.
 */
export function useBookingChannels(params: UseBookingChannelsParams | undefined) {
  const api = useApiClient();
  const venueId = params?.venueId ?? "";
  const { data, error, refetch } = useQuery<DailyBookingMetricsBody>({
    queryKey: ["booking-channels", venueId],
    queryFn: () => api.reservations.getBookingChannels({ venueId }),
    enabled: venueId !== "",
    refetchInterval: BOOKING_CHANNELS_REFRESH_MS,
  });
  return { data, error, refetch };
}
