import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import { TRACE_PARTY_MAX } from "@mbe/types";
import type { DayTraceResult, TraceReason } from "@mbe/types";
import { NO_VENUE, refusalOf, type ApiClient } from "./gen-tool-support.js";

/**
 * Why a date's times are open or not, from the same trace the Availability page's
 * "Why this day" view reads. check_availability only lists what is open and never says
 * why the rest is gone; this names the first rule that removed each time.
 */

const TRACE_NOTE =
  "This is the online guest's view of the day. Staff phone bookings skip the online booking window and the online party-size limit and can use times between seatings, so confirm a specific time with check_booking_time before telling staff it can't be booked.";
const PAST_DATE_NOTE =
  "This is a past date: the trace applies today's rules, so it may not match what was offered then.";

const TRACE_UNKNOWN = {
  unknown: true,
  error:
    "Couldn't read why this day looks the way it does. Tell the user you couldn't check and to try again shortly; do not say the venue is closed or fully booked.",
} as const;

/** A removed time's reason as a sentence the model can relay, from the rule's own facts. */
function reasonText(reason: TraceReason): string {
  switch (reason.code) {
    case "booking_paused":
      return `${reason.channel} booking is paused for this day.`;
    case "channel_not_offered":
      return `This service doesn't take ${reason.channel} bookings.`;
    case "closure":
      return "A closure covers this time.";
    case "nonexistent_local_time":
      return "This clock time doesn't exist that day (daylight saving).";
    case "no_suitable_table":
      return `No single table seats a party of ${reason.partySize}; tables are never combined.`;
    case "before_earliest":
      return `Too soon to book online: the earliest bookable time is ${reason.earliest}.`;
    case "after_latest_date":
      return `Too far ahead to book online: the last bookable date is ${reason.latestLocalDate}.`;
    case "no_free_table":
      return `All ${reason.suitableTables} tables that fit this party are taken for the length of the stay.`;
    case "party_size":
      if (reason.minPartySize !== undefined) {
        return `A party of ${reason.partySize} is too small: this service takes parties of ${reason.minPartySize} or more.`;
      }
      return `A party of ${reason.partySize} is over the online limit of ${reason.maxPartySize}.`;
    case "pacing":
      return `Pacing: ${reason.covers} covers already start in the ${reason.windowMinutes} minutes from this time, and adding ${reason.partySize} would pass the ${reason.scope} limit of ${reason.limit}.`;
  }
}

function explained(trace: DayTraceResult) {
  const times = trace.times.map((t) =>
    t.outcome === "bookable" || !t.reason
      ? { time: t.time, service: t.serviceName, open: true as const }
      : {
          time: t.time,
          service: t.serviceName,
          open: false as const,
          code: t.reason.code,
          why: reasonText(t.reason),
        }
  );
  return {
    date: trace.serviceDate,
    partySize: trace.partySize,
    view: trace.channel,
    layers: trace.day.explanation.map(({ kind, label, effect }) => ({ kind, label, effect })),
    times,
    note:
      trace.basis === "current_rules_past_date" ? `${TRACE_NOTE} ${PAST_DATE_NOTE}` : TRACE_NOTE,
  };
}

export function createExplainAvailabilityTools(
  log: FastifyBaseLogger,
  api: ApiClient,
  { venueId }: { readonly venueId?: string | undefined }
): ToolSet {
  return {
    explain_availability: tool({
      description:
        "Explain a date's online booking times for a party: every candidate time, whether it is open, and for each closed one the first rule that removed it (closure, paused booking, too soon or too far ahead, no table that seats the party, tables taken, or pacing), plus the day's schedule, closure and Tonight layers. Use it to say WHY check_availability shows few or no slots. How times are decided: a booking holds its table for the venue's stay length, longer for bigger parties; one table must seat the whole party and tables are never combined; pacing caps how many covers may start in a time window; online guests also face the booking window (how soon and how far ahead) and a party-size limit, and staff phone bookings do not. Read-only, and the online view only: confirm a specific time for staff with check_booking_time.",
      inputSchema: z.object({
        date: z.string().describe("Date in YYYY-MM-DD format"),
        partySize: z.number().describe(`Number of guests, 1 to ${TRACE_PARTY_MAX}`),
      }),
      execute: async ({ date, partySize }) => {
        if (!venueId) return NO_VENUE;
        if (!Number.isInteger(partySize) || partySize < 1 || partySize > TRACE_PARTY_MAX) {
          return {
            rejected: true,
            error: `The party size must be a whole number from 1 to ${TRACE_PARTY_MAX}.`,
          };
        }
        log.info({ venueId, date, partySize }, "explain_availability tool called");
        try {
          return explained(await api.availability.traceDay(venueId, { date, partySize }));
        } catch (err) {
          log.error({ err, venueId, date, partySize }, "explain_availability failed");
          const refusal = refusalOf(err);
          return refusal ? { rejected: true, error: refusal.detail } : TRACE_UNKNOWN;
        }
      },
    }),
  };
}
