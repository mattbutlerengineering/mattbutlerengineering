import { estimateDuration, turnMinutesAtV2 } from "@mbe/availability";
import type { AvailabilityConfigV2, VenueSettings } from "@mbe/types";

export interface StayRules {
  /** The venue's hours; `null` until they have loaded. */
  readonly config: AvailabilityConfigV2 | null;
  readonly settings: VenueSettings | null | undefined;
  readonly timeZone: string | null | undefined;
}

/**
 * How long a party seated at `start` stays, as the server works it out: the lengths of the service
 * it arrives in, else the venue's own. Until the hours have loaded, the venue's own.
 */
export function stayMinutesAt(rules: StayRules, start: Date, partySize: number): number {
  const { config, settings, timeZone } = rules;
  return config && timeZone
    ? turnMinutesAtV2({ timezone: timeZone, config, settings: settings ?? null }, start, partySize)
    : estimateDuration(partySize, settings);
}
