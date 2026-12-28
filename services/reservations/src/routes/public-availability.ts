import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import {
  ANY_TIME_MINUTE,
  limitingReason,
  type MissOutcome,
  type NoSlotSearchKey,
} from "../services/lost-demand.js";
import type { PublicAvailabilityDatesResponse, PublicMemberStatus } from "@mbe/types";
import {
  PUBLIC_AVAILABILITY_MAX_WINDOW_MINUTES,
  PublicAvailabilityDatesQuerySchema,
  PublicOverflowAvailabilityQuerySchema,
  createProblemDetails,
  effectiveMemberLeadDays,
  publicAvailabilityDatesQueryJsonSchema,
  publicAvailabilityDatesResponseJsonSchema,
  publicAvailabilityEndpoints,
} from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { addDays } from "@mbe/availability";
import { validateDateRange, validateDateString, validatePartySize } from "@mbe/database";
import { publicRateLimitHook } from "../middleware/public-rate-limit.js";
import { publicVenueScoped } from "./public-venue-scope.js";
import { verifiedMember } from "./public-member.js";
import { bookingBeingChanged } from "./manage-token-scope.js";
import { bookingWindow } from "../services/slot-rules.js";
import {
  civilDayOffset,
  getOverflowAvailability,
  slotLocalDateAndMinute,
} from "../services/group-overflow.js";

/** The longest range the dates listing accepts; matches the engine's own cap. */
const MAX_DATES_RANGE_DAYS = 60;
/** Yesterday plus the seven days the booking page's open-now chip looks ahead. */
const OPEN_NOW_LOOKAHEAD_DAYS = 8;
/** Dates ignore party size, so the listing asks the engine as a party of two. */
const DATES_LISTING_PARTY_SIZE = 2;
const MINUTES_PER_DAY = 24 * 60;

/**
 * Classifies a public availability search for the Lost Demand Ledger (#9484, #13119):
 * - Returns `null` when served (unspecified time with ≥1 open slot, or exact preferred time open).
 * - Returns `ANY_TIME_MINUTE` + `"complete_miss"` when no time was named and the whole day had no slot.
 * - Returns the venue-local requested minute + `"alternative"` when an exact miss has an open slot
 *   within ±`windowMinutes`, or `"complete_miss"` otherwise.
 */
function classifyMissedSearch(input: {
  open: ReadonlyArray<{ time: string }>;
  serviceDate: string;
  time: string | undefined;
  windowMinutes: number;
  ianaTimezone: string;
}): { requestedMinute: number; outcome: MissOutcome } | null {
  const { open, serviceDate, time, windowMinutes, ianaTimezone } = input;
  if (time === undefined) {
    return open.length === 0
      ? { requestedMinute: ANY_TIME_MINUTE, outcome: "complete_miss" }
      : null;
  }
  const [hours, minutes] = time.split(":").map(Number);
  const requestedMinute = (hours ?? 0) * 60 + (minutes ?? 0);
  const relativeMinutes: number[] = [];
  for (const slot of open) {
    const local = slotLocalDateAndMinute(slot.time, ianaTimezone);
    if (!local) continue;
    const dayOffset = civilDayOffset(local.date, serviceDate);
    if (dayOffset < -1 || dayOffset > 1) continue;
    relativeMinutes.push(dayOffset * MINUTES_PER_DAY + local.minute);
  }
  // "00:30" can also mean half past midnight at the end of this service day.
  const distanceTo = (minute: number) =>
    Math.min(
      Math.abs(minute - requestedMinute),
      Math.abs(minute - requestedMinute - MINUTES_PER_DAY)
    );
  if (relativeMinutes.some((minute) => distanceTo(minute) === 0)) {
    return null;
  }
  const hasAlternative =
    windowMinutes > 0 && relativeMinutes.some((minute) => distanceTo(minute) <= windowMinutes);
  return {
    requestedMinute,
    outcome: hasAlternative ? "alternative" : "complete_miss",
  };
}

export const publicAvailabilityRoutes: FastifyPluginAsync = async (fastify) => {
  const { availabilityService, venueService, lostDemandService, floorPlanSectionService } =
    fastify.services;

  /** Never slows or fails the guest's response: errors are logged, not thrown. */
  function recordLostDemand(search: NoSlotSearchKey, request: FastifyRequest): void {
    const sessionHeader = request.headers["x-session-id"];
    const signals = {
      sessionId: typeof sessionHeader === "string" && sessionHeader ? sessionHeader : undefined,
      ip: request.ip,
      userAgent: request.headers["user-agent"],
    };
    try {
      void Promise.resolve(
        lostDemandService.recordNoSlotSearch(search, signals, request.log)
      ).catch((error: unknown) =>
        request.log.warn({ err: error }, "lost-demand: recorder rejected")
      );
    } catch (error) {
      request.log.warn({ err: error }, "lost-demand: recorder threw");
    }
  }

  fastify.get<{
    Params: { slug: string };
    Reply: { data: PublicMemberStatus } | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/member",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "Whether the request's member link opens the early booking window (public)",
        tags: ["Public"],
        params: {
          type: "object",
          properties: { slug: { type: "string" } },
          required: ["slug"],
        },
        response: {
          200: {
            type: "object",
            properties: {
              data: {
                type: "object",
                properties: { member: { type: "boolean" }, leadDays: { type: "integer" } },
                required: ["member", "leadDays"],
              },
            },
          },
        },
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: (slug) => ({
          title: "Venue Not Found",
          detail: `No venue found with slug '${slug}'.`,
        }),
      },
      async (request, reply) => {
        const venue = await venueService.getBySlug(request.params.slug);
        // Every non-member reading is the same reply, so it never says why a link failed.
        if (!venue || (await verifiedMember(request, venue.id)) === null) {
          return reply.send({ data: { member: false, leadDays: 0 } });
        }
        return reply.send({
          data: { member: true, leadDays: effectiveMemberLeadDays(venue.settings) },
        });
      }
    )
  );

  registerEndpoint(fastify, publicAvailabilityEndpoints.list, {
    docs: { summary: "Get available time slots (public)", tags: ["Public"] },
    preHandler: publicRateLimitHook,
    handler: publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: (slug) => ({
          title: "Venue Not Found",
          detail: `No venue found with slug '${slug}'.`,
        }),
      },
      async (request, reply) => {
        const { slug } = request.params;
        const { date, partySize, time, windowMinutes, experienceId, sectionId } = request.query;

        // ADR-026 §3.3 item 3: resolve via the SECURITY DEFINER function, then
        // run the rest of the lookup (venue re-fetch + slot generation) inside
        // that venue's RLS context, never an unscoped slug read.

        const venue = await venueService.getBySlug(slug);
        if (!venue) {
          return reply
            .status(404)
            .send(
              createProblemDetails(404, "Venue Not Found", `No venue found with slug '${slug}'.`)
            );
        }

        const dateResult = validateDateString(date);
        if (!dateResult.valid) {
          return reply
            .status(400)
            .send(createProblemDetails(400, "Invalid Date", dateResult.error));
        }

        const partySizeResult = validatePartySize(partySize);
        if (!partySizeResult.valid) {
          return reply
            .status(400)
            .send(createProblemDetails(400, "Invalid Party Size", partySizeResult.error));
        }

        let parsedWindowMinutes = 0;
        if (windowMinutes !== undefined) {
          if (time === undefined) {
            return reply
              .status(400)
              .send(
                createProblemDetails(
                  400,
                  "Invalid Time Window",
                  "windowMinutes requires a preferred time."
                )
              );
          }
          parsedWindowMinutes = Number(windowMinutes);
          if (
            !Number.isInteger(parsedWindowMinutes) ||
            parsedWindowMinutes < 0 ||
            parsedWindowMinutes > PUBLIC_AVAILABILITY_MAX_WINDOW_MINUTES
          ) {
            return reply
              .status(400)
              .send(
                createProblemDetails(
                  400,
                  "Invalid Time Window",
                  `windowMinutes must be an integer between 0 and ${PUBLIC_AVAILABILITY_MAX_WINDOW_MINUTES}.`
                )
              );
          }
        }

        if (sectionId) {
          const selectable = await floorPlanSectionService.isPublicSelectableSection(
            venue.id,
            sectionId
          );
          if (!selectable) {
            return reply
              .status(404)
              .send(
                createProblemDetails(
                  404,
                  "Section Not Found",
                  "The requested section is not available for booking."
                )
              );
          }
        }

        const excludeReservationId = await bookingBeingChanged(request, venue.id);
        const {
          slots,
          demand,
          openings = [],
          waitlistTimes,
          ...notices
        } = await availabilityService.getDayAvailability(
          venue.id,
          date,
          partySizeResult.value,
          undefined,
          {
            logger: request.log,
            member: (await verifiedMember(request, venue.id)) !== null,
            ...(excludeReservationId ? { excludeReservationId } : {}),
            ...(sectionId ? { sectionId } : {}),
          }
        );

        const open = slots.filter((s) => s.available);

        // Fire-and-forget: a closed or paused day is not turned-away demand.
        // Searches never grant permission to change a reservation.
        if (!notices.closure && !notices.bookingPaused) {
          const missed = classifyMissedSearch({
            open,
            serviceDate: date,
            time,
            windowMinutes: parsedWindowMinutes,
            ianaTimezone: venue.ianaTimezone,
          });
          if (missed !== null) {
            recordLostDemand(
              {
                venueId: venue.id,
                date,
                requestedMinute: missed.requestedMinute,
                partySize: partySizeResult.value,
                reason: limitingReason({
                  requestedMinute: missed.requestedMinute,
                  hasSeatings: demand?.hasSeatings ?? false,
                  refusals: demand?.refusals ?? [],
                }),
                outcome: missed.outcome,
              },
              request
            );
          }
        }

        // Count one impression per distinct offer, regardless of how many tables fit.
        const offers = new Map(
          openings
            .filter((o) => !experienceId || o.experience.id === experienceId)
            .map(({ time, end, experience: { id, name } }) => [
              JSON.stringify([id, time]),
              { time, available: true, experience: { id, name, end } },
            ])
        );
        if (offers.size)
          request.log.info(
            {
              venueId: venue.id,
              date,
              offers: [...offers.values()].map((o) => ({ id: o.experience.id, time: o.time })),
            },
            "experience_offers"
          );
        return {
          data: experienceId ? [] : open,
          ...(offers.size ? { offers: [...offers.values()] } : {}),
          ...notices,
          ...(waitlistTimes?.length ? { waitlistTimes } : {}),
        };
      }
    ),
  });

  fastify.get<{
    Params: { slug: string };
    Querystring: { from: string; to: string };
    Reply: PublicAvailabilityDatesResponse | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/availability/dates",
    {
      preHandler: publicRateLimitHook,
      schema: {
        summary: "List closed dates in a range (public)",
        description:
          "The dates in the range the venue is closed, each with the guest message. Lets the booking calendar disable them before a guest picks one.",
        tags: ["Public"],
        params: {
          type: "object",
          properties: { slug: { type: "string" } },
          required: ["slug"],
        },
        querystring: publicAvailabilityDatesQueryJsonSchema,
        response: { 200: publicAvailabilityDatesResponseJsonSchema },
      },
    },
    publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: (slug) => ({
          title: "Venue Not Found",
          detail: `No venue found with slug '${slug}'.`,
        }),
      },
      async (request, reply) => {
        const { slug } = request.params;
        const { from, to } = request.query;

        const venue = await venueService.getBySlug(slug);
        if (!venue) {
          return reply
            .status(404)
            .send(
              createProblemDetails(404, "Venue Not Found", `No venue found with slug '${slug}'.`)
            );
        }

        const rangeResult = validateDateRange(from, to, MAX_DATES_RANGE_DAYS);
        if (!rangeResult.valid) {
          return reply
            .status(400)
            .send(createProblemDetails(400, "Invalid Date Range", rangeResult.error ?? ""));
        }

        // No date past what this caller may book is worth computing: the guest
        // window, widened by `memberLeadDays` for a verified member (#10120).
        const member = (await verifiedMember(request, venue.id)) !== null;
        const { latestLocalDate } = bookingWindow(venue.settings, new Date(), venue.ianaTimezone, {
          member,
        });
        if (latestLocalDate !== null && latestLocalDate < from) return reply.send({ data: [] });

        // The page's open-now chip reads a week ahead (from yesterday), however short the window.
        const chipHorizon = addDays(from, OPEN_NOW_LOOKAHEAD_DAYS);
        const floor = chipHorizon < to ? chipHorizon : to;
        const clamped = latestLocalDate !== null && latestLocalDate < to ? latestLocalDate : to;
        const last = clamped > floor ? clamped : floor;
        const closed = await availabilityService.getClosedDates(
          venue.id,
          from,
          last,
          DATES_LISTING_PARTY_SIZE,
          { logger: request.log, member }
        );

        return reply.send({ data: closed });
      }
    )
  );

  registerEndpoint(fastify, publicAvailabilityEndpoints.hours, {
    docs: {
      summary: "List the real open hours in a range (public)",
      description:
        "The hours the venue really keeps on each date, after special hours and closures. A date it is shut has no windows; a venue that never set hours lists only its closures.",
      tags: ["Public"],
    },
    preHandler: publicRateLimitHook,
    handler: publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: (slug) => ({
          title: "Venue Not Found",
          detail: `No venue found with slug '${slug}'.`,
        }),
      },
      async (request, reply) => {
        const { slug } = request.params;
        const { from, to } = PublicAvailabilityDatesQuerySchema.parse(request.query);

        const venue = await venueService.getBySlug(slug);
        if (!venue) {
          return reply
            .status(404)
            .send(
              createProblemDetails(404, "Venue Not Found", `No venue found with slug '${slug}'.`)
            );
        }

        const rangeResult = validateDateRange(from, to, MAX_DATES_RANGE_DAYS);
        if (!rangeResult.valid) {
          return reply
            .status(400)
            .send(createProblemDetails(400, "Invalid Date Range", rangeResult.error ?? ""));
        }

        const data = await availabilityService.getOpenHours(venue.id, from, to, {
          logger: request.log,
        });
        return { data };
      }
    ),
  });

  registerEndpoint(fastify, publicAvailabilityEndpoints.overflow, {
    docs: { summary: "Get sister-venue overflow availability (public)", tags: ["Public"] },
    preHandler: publicRateLimitHook,
    handler: publicVenueScoped(
      {
        slug: (request) => request.params.slug,
        notFound: (slug) => ({
          title: "Venue Not Found",
          detail: `No venue found with slug '${slug}'.`,
        }),
      },
      async (request, reply) => {
        const { slug } = request.params;
        const parsedQuery = PublicOverflowAvailabilityQuerySchema.safeParse(request.query);
        if (!parsedQuery.success) {
          return reply
            .status(400)
            .send(createProblemDetails(400, "Invalid Query", parsedQuery.error.message));
        }
        const { date, partySize, preferredTime } = parsedQuery.data;

        const venue = await venueService.getBySlug(slug);
        if (!venue) {
          return reply
            .status(404)
            .send(
              createProblemDetails(404, "Venue Not Found", `No venue found with slug '${slug}'.`)
            );
        }

        const dateResult = validateDateString(date);
        if (!dateResult.valid) {
          return reply
            .status(400)
            .send(createProblemDetails(400, "Invalid Date", dateResult.error));
        }

        const partySizeResult = validatePartySize(partySize);
        if (!partySizeResult.valid) {
          return reply
            .status(400)
            .send(createProblemDetails(400, "Invalid Party Size", partySizeResult.error));
        }

        return getOverflowAvailability(
          {
            primaryVenue: venue,
            date,
            partySize: partySizeResult.value,
            preferredTime,
            logger: request.log,
          },
          { getDayAvailability: availabilityService.getDayAvailability }
        );
      }
    ),
  });
};
