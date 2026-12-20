import { serviceLog } from "./service-log.js";

import { shadowTally } from "./shadow-summary.js";
import { localDateTimeOf, shadowTraceDay, traceDayV2 } from "@mbe/availability";
import type { DayTraceResult } from "@mbe/types";
import { bookingWindow } from "./slot-rules.js";
import {
  VenueNotFoundError,
  loadAvailabilitySnapshot,
  type SnapshotLogger,
} from "./availability-snapshot.js";

const CONSOLE_LOGGER: SnapshotLogger = {
  warn: (obj, msg) => serviceLog().warn(obj, msg),
};

/**
 * Staff's per-day slot trace: the guest listing's pipeline (engine seatings, then the
 * venue's booking window) run for one date, with the rule that removed each time.
 * Read-only. Callers must be inside the venue's context (`venueScoped`).
 *
 * A past date is traced against today's rules and no booking window: it shows what the
 * rules produce now, which is not necessarily what was offered then.
 *
 * Shadow mode (ADR-037): traceDay's answer stands; the pipeline's disagreements are logged.
 */
export async function traceAvailabilityDay(
  venueId: string,
  date: string,
  partySize: number,
  now: Date,
  logger: SnapshotLogger = CONSOLE_LOGGER
): Promise<DayTraceResult | null> {
  let loaded;
  try {
    loaded = await loadAvailabilitySnapshot(venueId, date, date, now);
  } catch (error) {
    if (error instanceof VenueNotFoundError) return null;
    throw error;
  }
  const { snapshot, snapshotV2, venueSettings } = loaded;
  const timezone = snapshotV2 ? snapshotV2.timezone : snapshot.timezone;
  const isPast = date < localDateTimeOf(now, timezone).date;
  const window = isPast
    ? undefined
    : (({ earliest, latestLocalDate }) => ({ earliest, latestLocalDate }))(
        bookingWindow(venueSettings, now, timezone)
      );
  if (snapshotV2) {
    const { day, times } = traceDayV2(snapshotV2, date, {
      partySize,
      now,
      channel: "online",
      window,
    });
    return {
      serviceDate: date,
      partySize,
      channel: "online",
      day,
      times,
      basis: isPast ? "current_rules_past_date" : "current_rules",
    };
  }
  const tally = shadowTally("availability_trace");
  const { day, times } = shadowTraceDay(
    snapshot,
    date,
    { partySize, now, channel: "online", window },
    (mismatch) => {
      tally.mismatched();
      logger.warn(
        { venueId, channel: "online", ...mismatch },
        "availability_pipeline_shadow_mismatch"
      );
    },
    undefined,
    tally.compared
  );
  return {
    serviceDate: date,
    partySize,
    channel: "online",
    day,
    times,
    basis: isPast ? "current_rules_past_date" : "current_rules",
  };
}
