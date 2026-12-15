import type {
  FastifyInstance,
  FastifyRequest,
  FastifyReply,
  preHandlerAsyncHookHandler,
} from "fastify";
import {
  createProblemDetails,
  eventsStreamQueryJsonSchema,
  presenceBodyJsonSchema,
  deriveTableDisplayStatus,
  type PresenceAction,
  type PresenceFocus,
  type Reservation,
  type TableStatusDelta,
} from "@mbe/types";
import { requireAuth, requireVenueAccess } from "@mbe/auth/fastify";
import type { ReservationEvent } from "../services/events.js";
import { SseConnectionManager } from "../services/sse-connection-manager.js";
import {
  createInMemoryPresenceStore,
  createPresenceBroadcaster,
  type PresenceStore,
} from "../services/presence-store.js";
import { bodyVenueId, queryVenueId } from "./named-venue.js";

/** Heartbeats arrive about every 10 s, so 30 a minute leaves headroom for retries. */
const PRESENCE_RATE_LIMIT = { max: 30, timeWindow: "1 minute" } as const;

/** Shared connection manager — one per process. */
const connectionManager = new SseConnectionManager();

/**
 * Domain event types whose `data` is a `Reservation` representing a
 * reservation/hold transition that can flip a table's derived display
 * status (see `deriveTableDisplayStatus` in @mbe/types).
 */
const RESERVATION_TRANSITION_EVENT_TYPES: ReadonlySet<ReservationEvent["type"]> = new Set([
  "reservation:created",
  "reservation:updated",
  "reservation:cancelled",
  "hold:confirmed",
]);

/**
 * Derive the per-table status delta for a reservation/hold transition
 * event. Returns `[]` for event types this doesn't apply to.
 *
 * `hasActiveHold` (physical seating/occupancy) isn't carried on these
 * events' `Reservation` payload, so it's treated as `false` here. The
 * `table:updated` event (which does carry occupancy via `Table.status`)
 * is a separate signal, wired up when the floor plan canvas consumes
 * this stream (#3834/#3835).
 */
export function deriveTableStatusDelta(event: ReservationEvent): TableStatusDelta[] {
  if (!RESERVATION_TRANSITION_EVENT_TYPES.has(event.type)) {
    return [];
  }

  const reservation = event.data as Reservation;
  const status = deriveTableDisplayStatus({
    reservation,
    hasActiveHold: false,
    now: new Date(),
  });

  return [{ tableId: reservation.tableId, status }];
}

export async function eventRoutes(fastify: FastifyInstance): Promise<void> {
  // The route depends on the PresenceStore interface only; a shared backend
  // can replace the in-memory one when reservations-api scales past one instance.
  const presenceStore: PresenceStore = createInMemoryPresenceStore();
  const presence = createPresenceBroadcaster({
    store: presenceStore,
    emit: (event) => fastify.reservationEvents.emitChange(event),
  });
  presence.start();
  fastify.addHook("onClose", async () => presence.stop());

  // Per-user cap enforced by hand: a route-level config.rateLimit would replace
  // the global limiter and answer after validation/auth (gotchas-fastify.md).
  const presenceLimiter = fastify.createRateLimit({
    ...PRESENCE_RATE_LIMIT,
    keyGenerator: (request: FastifyRequest) => request.user?.raw.sub ?? request.ip,
  });
  const enforcePresenceLimit: preHandlerAsyncHookHandler = async (request, reply) => {
    const limit = await presenceLimiter(request);
    if (limit.isAllowed || !limit.isExceeded) return;

    reply.header("Retry-After", limit.ttlInSeconds);
    return reply.status(429).send({
      type: "https://httpproblems.com/http-status/429",
      title: "Too Many Requests",
      status: 429,
      detail: `Rate limit exceeded. Retry after ${limit.ttlInSeconds} seconds.`,
      retryAfter: limit.ttlInSeconds,
    });
  };

  // Re-derive per-table display-status deltas from reservation/hold
  // transitions and re-emit as `table-status:changed` — changed tables
  // only, never a full floor-plan resync (payload-growth risk, proposal
  // #3803). Registered once per app boot via the raw EventEmitter `on`
  // (not the connection-counted `onChange` wrapper) so every connected
  // client's own `handleEvent` below forwards a single, consistent
  // derived event instead of each connection re-deriving independently.
  fastify.reservationEvents.on("change", (event: ReservationEvent) => {
    const changes = deriveTableStatusDelta(event);
    fastify.reservationEvents.emitTableStatusChanged(event.venueId, changes);
  });

  // GET /events/stream - Server-Sent Events stream
  fastify.get<{
    Querystring: { venueId?: string };
  }>(
    "/stream",
    {
      preHandler: [requireAuth, requireVenueAccess(fastify.venueMembershipLookup, queryVenueId)],
      schema: {
        summary: "Subscribe to real-time reservation events",
        operationId: "streamEvents",
        description:
          "Server-Sent Events (SSE) endpoint for real-time updates. " +
          "Requires venueId — the caller must be a member of that venue (or platform admin). " +
          "Connect to receive live notifications of reservation changes, holds, and table updates.",
        tags: ["Events"],
        querystring: eventsStreamQueryJsonSchema,
        response: {
          200: {
            description: "SSE stream established",
            type: "string",
          },
        },
      },
    },
    async (
      request: FastifyRequest<{ Querystring: { venueId?: string; testClose?: string } }>,
      reply: FastifyReply
    ) => {
      const { venueId, testClose } = request.query;
      const clientIp = request.ip;

      // --- Guard: max connections per IP ---
      const result = connectionManager.accept(request, reply);
      if (!result.ok) {
        request.log.warn(
          { ip: clientIp, reason: result.reason },
          "SSE connection rejected: per-IP limit reached"
        );
        return reply
          .code(429)
          .send(createProblemDetails(429, "Too Many Connections", result.reason));
      }

      const { connection } = result;

      // Domain event handler — filter by venueId, write to connection
      const handleEvent = (event: ReservationEvent) => {
        if (venueId && event.venueId !== venueId) return;
        connection.write(event);
      };

      // Subscribe to domain events
      fastify.reservationEvents.onChange(handleEvent);
      fastify.log.info(
        {
          connectionId: connection.id,
          ip: clientIp,
          connections: fastify.reservationEvents.getConnectionCount(),
        },
        "SSE client connected"
      );

      // Unsubscribe and log on disconnect
      request.raw.on("close", () => {
        fastify.reservationEvents.offChange(handleEvent);
        fastify.log.info(
          {
            connectionId: connection.id,
            ip: clientIp,
            connections: fastify.reservationEvents.getConnectionCount(),
          },
          "SSE client disconnected"
        );
      });

      // TEST-ONLY: automatically close after a fixed delay to allow app.inject to complete.
      // The testClose param is a boolean flag — its value is ignored to prevent
      // user-controlled data from flowing into setTimeout (CodeQL js/resource-exhaustion).
      if (process.env.NODE_ENV === "test" && testClose) {
        const TEST_CLOSE_TIMEOUT_MS = 50;
        setTimeout(() => {
          if (!reply.raw.writableEnded) {
            reply.raw.end();
          }
        }, TEST_CLOSE_TIMEOUT_MS);
      }
    }
  );

  // POST /events/presence - staff presence heartbeat (Host Stand)
  fastify.post<{
    Body: { venueId: string; focus?: PresenceFocus | null; action?: PresenceAction };
  }>(
    "/presence",
    {
      preHandler: [
        requireAuth,
        enforcePresenceLimit,
        requireVenueAccess(fastify.venueMembershipLookup, bodyVenueId),
      ],
      schema: {
        summary: "Report staff presence in a venue",
        operationId: "postPresence",
        description:
          "Heartbeat (about every 10 s) naming what the caller is looking at or seating. " +
          "The venue's presence snapshot is broadcast as `presence:changed` on the event stream " +
          "only when it changes. Presence is in memory and expires after about 25 s.",
        tags: ["Events"],
        body: presenceBodyJsonSchema,
        response: { 204: { description: "Presence recorded", type: "null" } },
      },
    },
    async (request, reply) => {
      const user = request.user;
      if (!user) {
        return reply.code(401).send(createProblemDetails(401, "Unauthorized", "Missing identity"));
      }
      const { venueId, focus, action } = request.body;
      presence.heartbeat(venueId, {
        userId: user.id,
        name: user.name?.trim() || null,
        focus: focus ?? null,
        action: action ?? "viewing",
      });
      return reply.code(204).send();
    }
  );
}
