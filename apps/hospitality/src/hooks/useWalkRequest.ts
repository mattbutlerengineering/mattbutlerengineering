import type { WalkResult } from "@mbe/types";
import { createQueryHook } from "./create-query-hook.js";
import { AVAILABILITY_WALK_QUERY_KEY } from "./useAvailability.js";

/** One request walked through the eight gates of the availability pipeline (the gate walkthrough). */
export const useWalkRequest = createQueryHook<
  WalkResult | null,
  {
    venueId: string | null;
    date: string;
    time: string;
    partySize: number;
    channel: "online" | "phone";
  }
>({
  key: AVAILABILITY_WALK_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId
      ? api.availability.walkRequest(params.venueId, {
          date: params.date,
          time: params.time,
          partySize: params.partySize,
          channel: params.channel,
        })
      : null,
  getEnabled: (params) => !!params?.venueId,
  keepPreviousData: true,
});
