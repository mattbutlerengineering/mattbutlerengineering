import {
  reservationEventEndpoints,
  venueTimeUpgradeEndpoints,
  type ReservationTimeUpgradeStatus,
  type TimeUpgradeChangeSummary,
  type TimeUpgradeMode,
  type TimeUpgradeNotificationStatus,
  type TimeUpgradePilotReport,
  type VenueTimeUpgradeSettings,
} from "@mbe/types";
import type { ApiClient } from "./client.js";

export interface ListTimeUpgradeChangesParams {
  date?: string;
  reservationId?: string;
  status?: ReservationTimeUpgradeStatus;
  notificationStatus?: TimeUpgradeNotificationStatus;
}

export interface GetTimeUpgradeReportParams {
  from?: string;
  to?: string;
}

export interface ReservationEventEntry {
  id: string;
  kind: string;
  actorType: string;
  actorId: string | null;
  actedVia: "agent" | null;
  fromState: unknown;
  toState: unknown;
  createdAt: string;
}

/**
 * Host/operator controls, live changed-reservation view, and aggregate non-PII
 * pilot report for reservation time upgrades (#13124).
 */
export class TimeUpgradesClient {
  constructor(private client: ApiClient) {}

  async getSettings(venueId: string): Promise<VenueTimeUpgradeSettings> {
    const { data } = await this.client.call(venueTimeUpgradeEndpoints.getSettings, {
      params: { id: venueId },
    });
    return data;
  }

  async setMode(
    venueId: string,
    timeUpgradeMode: TimeUpgradeMode
  ): Promise<VenueTimeUpgradeSettings> {
    const { data } = await this.client.call(venueTimeUpgradeEndpoints.setMode, {
      params: { id: venueId },
      body: { timeUpgradeMode },
    });
    return data;
  }

  async listChanges(
    venueId: string,
    query: ListTimeUpgradeChangesParams = {}
  ): Promise<TimeUpgradeChangeSummary[]> {
    const { data } = await this.client.call(venueTimeUpgradeEndpoints.listChanges, {
      params: { id: venueId },
      query,
    });
    return data;
  }

  async getReport(
    venueId: string,
    query: GetTimeUpgradeReportParams = {}
  ): Promise<TimeUpgradePilotReport> {
    const { data } = await this.client.call(venueTimeUpgradeEndpoints.getReport, {
      params: { id: venueId },
      query,
    });
    return data;
  }

  async listReservationEvents(
    reservationId: string,
    query: { limit?: number; cursor?: string } = {}
  ): Promise<{ data: ReservationEventEntry[]; nextCursor: string | null }> {
    return this.client.call(reservationEventEndpoints.list, {
      params: { id: reservationId },
      query: { limit: query.limit ?? 50, ...(query.cursor ? { cursor: query.cursor } : {}) },
    });
  }

  async acknowledgeFollowUp(
    venueId: string,
    authorizationId: string,
    note?: string
  ): Promise<TimeUpgradeChangeSummary> {
    const { data } = await this.client.call(venueTimeUpgradeEndpoints.acknowledgeFollowUp, {
      params: { id: venueId, authorizationId },
      body: note ? { note } : undefined,
    });
    return data;
  }
}
