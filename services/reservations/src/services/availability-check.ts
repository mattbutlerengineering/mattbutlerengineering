import type {
  AvailabilityCheckBody,
  AvailabilityCheckResult,
  StayQuery,
  StayResult,
} from "@mbe/types";
import { availabilityService } from "./availability.js";
import { judgeBooking, rejectionDetail, venueWords, type GateOutcome } from "./assert-bookable.js";
import { prisma } from "./database.js";

function resultOf(outcome: GateOutcome): AvailabilityCheckResult {
  switch (outcome.kind) {
    case "ok":
      return { kind: "ok" };
    case "conflict":
      return {
        kind: "hard",
        reason: "conflict",
        message: rejectionDetail({ code: "outside-availability", reason: "conflict" }),
      };
    case "rejected": {
      const { rejection } = outcome;
      const message = rejectionDetail(rejection);
      if (rejection.code === "soft-limit") {
        return { kind: "soft", limits: rejection.limits, message };
      }
      // The check endpoint sends no date, so it never yields `date-mismatch`.
      const reason =
        rejection.code === "outside-availability" ? rejection.reason : "outside_service";
      return { kind: "hard", reason, message, ...venueWords(rejection) };
    }
  }
}

/**
 * What the staff form asks before submit: would the booking gate take this
 * phone booking? Read-only; the same judgement the write paths make, with no
 * override, so a `soft` answer is the cue to ask the caller for a reason.
 * The submit still passes through the gate, so a stale answer cannot book.
 */
export async function checkAvailability(
  venueId: string,
  body: AvailabilityCheckBody,
  now: Date
): Promise<AvailabilityCheckResult> {
  const outcome = await judgeBooking(
    prisma,
    {
      venueId,
      tableId: body.tableId,
      start: new Date(body.start),
      end: body.end === undefined ? undefined : new Date(body.end),
      partySize: body.partySize,
      channel: body.channel,
    },
    now
  );
  return resultOf(outcome);
}

/**
 * How long a booking of this party starting then lasts, by the turn times of its service: what
 * a caller needs to send a staff booking's real end (#14745). Null for an unknown venue.
 */
export async function bookingStay(
  venueId: string,
  query: StayQuery,
  now: Date
): Promise<StayResult | null> {
  const venue = await prisma.venue.findUnique({
    where: { id: venueId },
    select: { id: true, ianaTimezone: true },
  });
  if (!venue) return null;
  const start = new Date(query.start);
  return { minutes: await availabilityService.turnMinutes(venue, start, query.partySize, now) };
}
