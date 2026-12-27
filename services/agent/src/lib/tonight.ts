import { currentServiceDateV2, expandSectionBlocks } from "@mbe/availability";
import type { Reservation } from "@mbe/types";
import { todayIn, type ApiClient } from "./gen-tool-helpers.js";

/** The most rows the API returns in one page. */
const MAX_PAGE_SIZE = 100;

/**
 * The service day "tonight" means (ADR-029): after midnight it is still the day that opened. Falls
 * back to the calendar day when the venue's hours cannot be read; the tool's answer names the date.
 */
export async function currentServiceDayOf(
  api: ApiClient,
  venueId: string,
  timeZone: string | undefined
): Promise<string> {
  const now = new Date();
  try {
    const { config } = await api.availability.getConfigV2(venueId);
    return currentServiceDateV2(
      {
        timezone: timeZone ?? "UTC",
        config: {
          ...config,
          availabilityBlocks: expandSectionBlocks(config.availabilityBlocks, new Map()),
        },
        sectionMembership: new Map(),
      },
      now
    );
  } catch {
    return todayIn(timeZone, now);
  }
}

/** Every booking of one service day, page by page. */
export async function listDayReservations(
  api: ApiClient,
  params: { venueId: string; date: string; status?: Reservation["status"] }
): Promise<Reservation[]> {
  const rows: Reservation[] = [];
  for (let page = 1; ; page += 1) {
    const response = await api.reservations.list({ ...params, page, limit: MAX_PAGE_SIZE });
    rows.push(...response.data);
    if (!response.pagination?.hasNext) return rows;
  }
}
