import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ReservationTimeUpgradeStatus,
  TimeUpgradeMode,
  TimeUpgradeNotificationStatus,
} from "@mbe/types";
import { useApiClient } from "./useApiClient.js";

export const TIME_UPGRADE_SETTINGS_QUERY_KEY = "timeUpgradeSettings" as const;
export const TIME_UPGRADE_CHANGES_QUERY_KEY = "timeUpgradeChanges" as const;
export const TIME_UPGRADE_CHANGES_REFRESH_MS = 60_000;
const TIME_UPGRADE_REPORT_QUERY_KEY = "timeUpgradeReport" as const;
const RESERVATION_EVENTS_QUERY_KEY = "reservationEvents" as const;

export function useVenueTimeUpgradeSettings(params: {
  venueId: string | null | undefined;
  enabled?: boolean;
}) {
  const api = useApiClient();
  const venueId = params.venueId ?? null;
  return useQuery({
    queryKey: [TIME_UPGRADE_SETTINGS_QUERY_KEY, venueId],
    queryFn: () => api.timeUpgrades.getSettings(venueId!),
    enabled: Boolean(venueId) && params.enabled !== false,
  });
}

export function useSetVenueTimeUpgradeMode() {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ venueId, mode }: { venueId: string; mode: TimeUpgradeMode }) =>
      api.timeUpgrades.setMode(venueId, mode),
    onSuccess: (updated, { venueId }) => {
      queryClient.setQueryData([TIME_UPGRADE_SETTINGS_QUERY_KEY, venueId], updated);
      void queryClient.invalidateQueries({ queryKey: [TIME_UPGRADE_CHANGES_QUERY_KEY, venueId] });
      void queryClient.invalidateQueries({ queryKey: [TIME_UPGRADE_REPORT_QUERY_KEY, venueId] });
    },
  });
}

export function useVenueTimeUpgradeChanges(params: {
  venueId: string | null | undefined;
  date?: string;
  reservationId?: string;
  status?: ReservationTimeUpgradeStatus;
  notificationStatus?: TimeUpgradeNotificationStatus;
  enabled?: boolean;
}) {
  const api = useApiClient();
  const venueId = params.venueId ?? null;
  return useQuery({
    queryKey: [
      TIME_UPGRADE_CHANGES_QUERY_KEY,
      venueId,
      params.date ?? null,
      params.reservationId ?? null,
      params.status ?? null,
      params.notificationStatus ?? null,
    ],
    queryFn: () =>
      api.timeUpgrades.listChanges(venueId!, {
        ...(params.date ? { date: params.date } : {}),
        ...(params.reservationId ? { reservationId: params.reservationId } : {}),
        ...(params.status ? { status: params.status } : {}),
        ...(params.notificationStatus ? { notificationStatus: params.notificationStatus } : {}),
      }),
    enabled: Boolean(venueId) && params.enabled !== false,
    // Polled: a notice that fails or goes out sends no live event.
    refetchInterval: TIME_UPGRADE_CHANGES_REFRESH_MS,
  });
}

export function useVenueTimeUpgradeReport(params: {
  venueId: string | null | undefined;
  from?: string;
  to?: string;
  enabled?: boolean;
}) {
  const api = useApiClient();
  const venueId = params.venueId ?? null;
  return useQuery({
    queryKey: [TIME_UPGRADE_REPORT_QUERY_KEY, venueId, params.from ?? null, params.to ?? null],
    queryFn: () =>
      api.timeUpgrades.getReport(venueId!, {
        ...(params.from ? { from: params.from } : {}),
        ...(params.to ? { to: params.to } : {}),
      }),
    enabled: Boolean(venueId) && params.enabled !== false,
  });
}

export function useAcknowledgeTimeUpgradeFollowUp() {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      venueId,
      authorizationId,
      note,
    }: {
      venueId: string;
      authorizationId: string;
      note?: string;
    }) => api.timeUpgrades.acknowledgeFollowUp(venueId, authorizationId, note),
    onSuccess: (_updated, { venueId }) => {
      void queryClient.invalidateQueries({ queryKey: [TIME_UPGRADE_CHANGES_QUERY_KEY, venueId] });
      void queryClient.invalidateQueries({ queryKey: [TIME_UPGRADE_SETTINGS_QUERY_KEY, venueId] });
    },
  });
}

export function useReservationEvents(params: {
  reservationId: string | null | undefined;
  enabled?: boolean;
}) {
  const api = useApiClient();
  const reservationId = params.reservationId ?? null;
  return useQuery({
    queryKey: [RESERVATION_EVENTS_QUERY_KEY, reservationId],
    queryFn: () => api.timeUpgrades.listReservationEvents(reservationId!, { limit: 50 }),
    enabled: Boolean(reservationId) && params.enabled !== false,
  });
}
