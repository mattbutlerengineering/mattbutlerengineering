import type { ActivityPage, ActivityQuery } from "@mbe/types";
import { activityEndpoints } from "@mbe/types";
import type { ApiClient } from "./client.js";

/**
 * Venue group activity timeline client (#13898).
 */
export class ActivityClient {
  constructor(private client: ApiClient) {}

  async list(query: ActivityQuery): Promise<ActivityPage> {
    const cleanQuery: Record<string, string | undefined> = {
      venueGroupId: query.venueGroupId,
      venueId: query.venueId,
      categories: query.categories,
      actorType: query.actorType,
      from: query.from,
      to: query.to,
      q: query.q,
      shown: query.shown,
      cursor: query.cursor,
      limit: query.limit !== undefined ? String(query.limit) : undefined,
    };
    const filtered = Object.fromEntries(
      Object.entries(cleanQuery).filter(
        (entry): entry is [string, string] => entry[1] !== undefined
      )
    );
    return this.client.call(activityEndpoints.list, { query: filtered });
  }
}
