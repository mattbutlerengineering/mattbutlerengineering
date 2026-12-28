import type { BriefingStatus } from "@mbe/types";
import { briefingEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

export interface GetBriefingParams {
  date: string;
  venueId: string;
}

export interface BriefingGuest {
  id: string;
  name: string;
  visitCount: number;
  lastVisit: string | null;
  dietaryRestrictions: string[] | null;
  notes: string | null;
  staffNotes: Array<{ text: string; createdBy: string; createdAt: string }>;
  tags: string[] | null;
  communicationPreference: string | null;
}

export interface BriefingEntry {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  partySize: number;
  status: BriefingStatus;
  notes: string | null;
  cancellationReason: string | null;
  cancellationNote: string | null;
  guestName: string | null;
  guestId: string | null;
  userId: string | null;
  occasion: string | null;
  seatingPreference: string | null;
  tableId: string;
  table?: { id: string; name: string; tableNumber: string | null } | null;
  /** Every table of a party on joined tables; absent for a party on one table. */
  joinedTableNames?: string[];
  venueId: string | null;
  createdAt: string;
  updatedAt: string;
  guest: BriefingGuest | null;
}

export class BriefingClient {
  constructor(private client: ApiClient) {}

  /**
   * Get tonight's service briefing — PENDING and CONFIRMED reservations for
   * the given date and venue, enriched with full guest CRM data.
   */
  async list(params: GetBriefingParams): Promise<BriefingEntry[]> {
    // The declared response is assignable to `BriefingEntry[]`, so a drift
    // between the endpoint definition and these interfaces fails tsc here.
    return (await this.client.call(briefingEndpoints.list, { query: params })).data;
  }
}
