import { serviceDayInstant } from "../instant.js";
import { resolveDaySummary } from "../resolve-day.js";
import {
  freeCombinations,
  freeTables,
  seatingMinutes,
  type BookingChannel,
  type BookingSnapshot,
  type Slot,
} from "../slots.js";
import type { ServiceDate } from "../types.js";
import { createPipeline, type PipelineFacts } from "./run-pipeline.js";

/**
 * Every seating of `serviceDate` open to `channel`, with its free tables and
 * combinations, evaluated strictly through the eight-gate pipeline (ADR-037).
 *
 * Seatings stopped by gates 1–7 (venue off, booking window, closed day,
 * channel not offered, seating times, blocks, guest access) or online parties
 * over `maxPartySize` (ADR-039) are omitted. Seatings reaching gate 8 carry
 * `available: true` or `available: false` with `reason: "no_table" | "pacing"`.
 */
export function listSlots(
  snapshot: BookingSnapshot,
  serviceDate: ServiceDate,
  partySize: number,
  channel: BookingChannel,
  now: Date,
  sectionId?: string | null,
  facts?: PipelineFacts
): Slot[] {
  const day = resolveDaySummary(snapshot, serviceDate);
  const evaluate = createPipeline(snapshot);
  return day.services.flatMap((service) =>
    seatingMinutes(service).flatMap((minute): Slot[] => {
      const start = serviceDayInstant(serviceDate, minute, snapshot.timezone);
      if (!start) return [];
      const result = evaluate(
        { start, partySize, channel, ...(sectionId ? { sectionId } : {}) },
        now,
        facts
      );
      if (
        result.outcome === "unavailable" &&
        result.stoppedAt !== undefined &&
        result.stoppedAt < 8
      ) {
        return [];
      }
      // Online guests are never offered seatings over maxPartySize (ADR-039),
      // even when gate 8 also hits no_table.
      if (channel === "online" && result.softLimits.includes("party_size")) {
        return [];
      }
      if (result.outcome === "unavailable" && result.code === "no_table") {
        return [
          {
            start,
            serviceDate,
            minute,
            venueServiceId: service.venueServiceId,
            tables: [],
            available: false,
            reason: "no_table",
          },
        ];
      }
      const tables = freeTables(
        snapshot,
        day,
        minute,
        partySize,
        start,
        now,
        undefined,
        false,
        sectionId
      );
      const combos =
        tables.length === 0
          ? freeCombinations(
              snapshot,
              day,
              minute,
              partySize,
              start,
              now,
              undefined,
              false,
              sectionId
            )
          : [];
      const paced = !result.softLimits.includes("pacing");
      return [
        {
          start,
          serviceDate,
          minute,
          venueServiceId: service.venueServiceId,
          tables,
          ...(combos.length > 0 ? { combinations: combos, bestCombination: combos[0] } : {}),
          available: paced,
          ...(!paced ? { reason: "pacing" as const } : {}),
        },
      ];
    })
  );
}
