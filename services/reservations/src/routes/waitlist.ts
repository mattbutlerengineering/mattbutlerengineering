import type { FastifyPluginAsync } from "fastify";
import { createProblemDetails, waitlistEndpoints } from "@mbe/types";
import type { WaitlistEntry, WaitlistNotificationChannel } from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import type { OnPositionsImproved, WaitlistEntryData } from "../services/waitlist.js";
import {
  SmsDeliveryFailedError,
  SmsNotConfiguredError,
  validatePhone,
} from "../services/waitlist-notifier.js";
import { resolveGuestLink } from "../services/guest-link.js";
import { latestBookingLocale } from "../services/win-back-store.js";
import { venueScoped } from "./venue-scope.js";

/** 404 `detail` for a waitlist entry addressed by `:id`. */
const ENTRY_NOT_FOUND = "Waitlist entry not found";

/**
 * The venue owning the waitlist entry addressed by `:id`: by-id actions are
 * scoped to it, and an unknown id is a 403 for non-admins (never leaking
 * existence) and a 404 for admins.
 */
const entryVenue = {
  entity: "waitlist_entry",
  key: (request: { params: { id: string } }) => request.params.id,
  notFound: ENTRY_NOT_FOUND,
} as const;

function toNotificationChannel(
  value: string | null | undefined
): WaitlistNotificationChannel | null {
  return value === "sms" || value === "email" ? value : null;
}

/**
 * The entry as the wire carries it: timestamps as ISO strings, which is what the
 * response serializer made of the service's `Date`s before the schema was typed.
 */
function toWire(entry: WaitlistEntryData): WaitlistEntry {
  return {
    ...entry,
    guestEmail: entry.guestEmail ?? null,
    notifiedChannel: toNotificationChannel(entry.notifiedChannel),
    notifiedAt: entry.notifiedAt?.toISOString() ?? null,
    expiresAt: entry.expiresAt?.toISOString() ?? null,
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
  };
}

/**
 * Waitlist routes. Each registers from its `waitlistEndpoints` definition
 * (#9657), which declares the request schemas, the success response and the
 * error statuses.
 */
export const waitlistRoutes: FastifyPluginAsync = async (fastify) => {
  const { waitlistService } = fastify.services;

  // Fire-and-forget (same posture as notifyAdded): a failed SMS must never fail
  // the seat/cancel that triggered it, and runs after the queue is recalculated.
  const notifyImproved: OnPositionsImproved = (changes) => {
    for (const change of changes) {
      fastify.waitlistNotifier.notifyPositionUpdate(change).catch(() => {
        // Already logged inside the notifier
      });
    }
  };

  // POST / — create waitlist entry
  registerEndpoint(fastify, waitlistEndpoints.create, {
    docs: { summary: "Add to waitlist", operationId: "createWaitlistEntry", tags: ["Waitlist"] },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "body" }, async (request, reply) => {
      const { guestPhone } = request.body;
      if (!validatePhone(guestPhone)) {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "Invalid phone number"));
      }

      // Staff do not pick a language: a guest who has booked here keeps theirs (#14807).
      const body = request.body;
      const link = await resolveGuestLink(body);
      const locale =
        link.ok && link.guestId ? await latestBookingLocale(body.venueId, link.guestId) : undefined;
      const entry = await waitlistService.create({
        ...body,
        ...(locale ? { locale } : {}),
      });
      fastify.reservationEvents.emitWaitlistChanged(entry.venueId);

      // Fire-and-forget: SMS delivery failures must not block the response
      fastify.waitlistNotifier
        .notifyAdded({
          id: entry.id,
          guestPhone: entry.guestPhone,
          ...(entry.locale ? { locale: entry.locale } : {}),
          guestName: entry.guestName,
          position: entry.position,
          estimatedWaitMinutes: entry.estimatedWaitMinutes,
        })
        .catch(() => {
          // Already logged inside the notifier
        });

      return reply.code(201).send({ data: toWire(entry) });
    }),
  });

  // GET / — list waiting entries for venue
  registerEndpoint(fastify, waitlistEndpoints.list, {
    docs: {
      summary: "List waitlist entries",
      operationId: "listWaitlistEntries",
      tags: ["Waitlist"],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (_request, _reply, { venueId }) => {
      const entries = await waitlistService.withLiveEstimates(
        await waitlistService.listActive(venueId)
      );
      return { data: entries.map(toWire) };
    }),
  });

  // GET /:id — get single entry
  registerEndpoint(fastify, waitlistEndpoints.get, {
    docs: { summary: "Get waitlist entry", operationId: "getWaitlistEntry", tags: ["Waitlist"] },
    preValidation: requireAuth,
    handler: venueScoped(
      { venue: { ...entryVenue, load: (id) => waitlistService.getById(id) } },
      async (_request, _reply, { entity }) => {
        const [live] = await waitlistService.withLiveEstimates([entity]);
        return { data: toWire(live ?? entity) };
      }
    ),
  });

  // PUT /:id/notify — send "table ready" SMS and schedule 5-min claim window
  registerEndpoint(fastify, waitlistEndpoints.notify, {
    docs: {
      summary: "Notify guest table is ready",
      operationId: "notifyWaitlistEntry",
      tags: ["Waitlist"],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      { venue: { ...entryVenue, load: (id) => waitlistService.getById(id) } },
      async (_request, reply, { entity: entry }) => {
        let notified: boolean;
        try {
          notified = await fastify.waitlistNotifier.notifyTableReady({
            id: entry.id,
            guestPhone: entry.guestPhone,
            ...(entry.locale ? { locale: entry.locale } : {}),
            guestName: entry.guestName,
            guestEmail: entry.guestEmail ?? null,
            venueId: entry.venueId,
          });
        } catch (err) {
          if (err instanceof SmsNotConfiguredError) {
            return reply.code(503).send({
              type: "about:blank",
              title: "Service Unavailable",
              status: 503,
              detail:
                "SMS notifications are not configured for this environment; the guest was not texted.",
              code: "sms-not-configured",
            });
          }
          if (err instanceof SmsDeliveryFailedError) {
            return reply.code(502).send({
              type: "about:blank",
              title: "Bad Gateway",
              status: 502,
              detail: "Could not deliver the table-ready SMS; the guest was not texted.",
              code: "sms-delivery-failed",
            });
          }
          throw err;
        }

        // Re-read so the response carries the persisted notified state.
        const current = await waitlistService.getById(entry.id);
        if (notified) return { data: toWire(current ?? entry) };

        // The atomic transition lost the race (#12443): another host's
        // notify won, or the entry stopped waiting for some other reason.
        // `code` tells the caller which, so it never has to guess from a
        // timestamp whether its own request was the one that sent.
        const code: "already-notified" | "not-waiting" =
          current?.status === "notified" ? "already-notified" : "not-waiting";
        return reply.code(409).send({
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "Entry is no longer waiting; nothing was sent",
          code,
        });
      }
    ),
  });

  // PUT /:id/seat — mark seated, recalculate remaining
  registerEndpoint(fastify, waitlistEndpoints.seat, {
    docs: { summary: "Mark guest as seated", operationId: "seatWaitlistEntry", tags: ["Waitlist"] },
    preValidation: requireAuth,
    handler: venueScoped({ venue: entryVenue }, async (request, reply) => {
      const entry = await waitlistService.seat(request.params.id, notifyImproved);
      if (!entry) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", ENTRY_NOT_FOUND));
      }
      fastify.reservationEvents.emitWaitlistChanged(entry.venueId);
      return { data: toWire(entry) };
    }),
  });

  // PUT /:id/cancel — mark cancelled, recalculate remaining
  registerEndpoint(fastify, waitlistEndpoints.cancel, {
    docs: {
      summary: "Cancel waitlist entry",
      operationId: "cancelWaitlistEntry",
      tags: ["Waitlist"],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: entryVenue }, async (request, reply) => {
      const entry = await waitlistService.cancel(request.params.id, notifyImproved);
      if (!entry) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", ENTRY_NOT_FOUND));
      }
      fastify.reservationEvents.emitWaitlistChanged(entry.venueId);
      return { data: toWire(entry) };
    }),
  });

  // PUT /:id/expire — mark expired
  registerEndpoint(fastify, waitlistEndpoints.expire, {
    docs: {
      summary: "Mark waitlist entry as expired",
      operationId: "expireWaitlistEntry",
      tags: ["Waitlist"],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: entryVenue }, async (request, reply) => {
      const entry = await waitlistService.expire(request.params.id);
      if (!entry) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", ENTRY_NOT_FOUND));
      }
      fastify.reservationEvents.emitWaitlistChanged(entry.venueId);
      return { data: toWire(entry) };
    }),
  });
};
