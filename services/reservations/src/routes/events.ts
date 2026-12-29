import type {
  FastifyInstance,
  FastifyRequest,
  FastifyReply,
  preHandlerAsyncHookHandler,
} from "fastify";
import {
  createProblemDetails,
  eventsStreamQueryJsonSchema,
  presenceHeartbeatBodyJsonSchema,
  deriveTableDisplayStatus,
  type PresenceAction,
  type PresenceChangedEventData,
  type PresenceFocus,
  type Reservation,
  type TableStatusDelta,
} from "@mbe/types";
import { requireAuth, requireVenueAccess } from "@mbe/auth/fastify";
import type { ReservationEvent } from "../services/events.js";
import { InMemoryPresenceStore, PresenceBroadcaster } from "../services/presence-store.js";
import { SseConnectionManager } from "../services/sse-connection-manager.js";
import { bodyVenueId, queryVenueId } from "./named-venue.js";

/** Shared connection manager — one per process. */
const connectionManager = new SseConnectionManager();

/**
 * The JWT `name` claim is often the user's email (Auth0 database users). Presence
 * is broadcast to the whole venue, so anything containing "@" is treated as absent.
 */
function displayNameOrNull(name: string | undefined): string | null {
  return name && !name.includes("@") ? name : null;
}

/** Heartbeat is about every 10 s (6 per minute); 30 leaves room for bursts of focus changes. */
const PRESENCE_RATE_LIMIT = { max: 30, timeWindow: "1 minute" } as const;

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

  const tableIds = new Set([reservation.tableId, ...(reservation.combinedTableIds ?? [])]);
  return [...tableIds].map((tableId) => ({ tableId, status }));
}

export async function eventRoutes(fastify: FastifyInstance): Promise<void> {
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

  // Host Stand presence. The route sees only the PresenceStore interface (via
  // the broadcaster); swap the implementation here if a shared backend is needed.
  const presence = new PresenceBroadcaster(
    new InMemoryPresenceStore(),
    (venueId: string, data: PresenceChangedEventData) =>
      fastify.reservationEvents.emitChange({
        type: "presence:changed",
        venueId,
        timestamp: new Date().toISOString(),
        data,
      })
  );
  presence.start();
  fastify.addHook("onClose", async () => presence.stop());

  // Enforced by hand: a route-level `config.rateLimit` would replace the global
  // limiter, and `@fastify/rate-limit` runs only one limiter per request
  // (.claude/rules/gotchas-fastify.md). Keyed by user so a colleague is unaffected.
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

  // POST /events/presence - staff heartbeat (who is looking at / seating what)
  fastify.post<{
    Body: { venueId: string; focus?: PresenceFocus | null; action?: PresenceAction };
  }>(
    "/presence",
    {
      preValidation: requireAuth,
      preHandler: [
        requireVenueAccess(fastify.venueMembershipLookup, bodyVenueId),
        enforcePresenceLimit,
      ],
      schema: {
        summary: "Send a staff presence heartbeat",
        operationId: "postPresence",
        description:
          "Host Stand heartbeat (about every 10 s). The caller must be a member of venueId. " +
          "Changes are broadcast to that venue's SSE streams as `presence:changed` snapshots.",
        tags: ["Events"],
        body: presenceHeartbeatBodyJsonSchema,
        response: {
          204: { description: "Heartbeat recorded", type: "null" },
        },
      },
    },
    async (request, reply) => {
      const { venueId, focus, action } = request.body;
      const user = request.user;
      // requireAuth guarantees a user; fail closed if that ever stops being true.
      if (!user) {
        return reply.code(401).send(createProblemDetails(401, "Unauthorized", "Sign in required"));
      }
      presence.heartbeat(
        venueId,
        { userId: user.raw.sub ?? user.id, name: displayNameOrNull(user.name) },
        { focus, action }
      );
      return reply.code(204).send();
    }
  );

  // GET /events/stream - Server-Sent Events stream
  fastify.get<{
    Querystring: { venueId?: string };
  }>(
    "/stream",
    {
      preValidation: requireAuth,
      preHandler: requireVenueAccess(fastify.venueMembershipLookup, queryVenueId),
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

      // --- Guard: max connections per person ---
      const result = connectionManager.accept(request, reply);
      if (!result.ok) {
        request.log.warn(
          { ip: clientIp, reason: result.reason },
          "SSE connection rejected: per-person limit reached"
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

      // Unsubscribe and log on disconnect (idempotent: both request close and
      // the test-only auto-close timer release the listener and counter).
      let cleanedUp = false;
      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        fastify.reservationEvents.offChange(handleEvent);
        fastify.log.info(
          {
            connectionId: connection.id,
            ip: clientIp,
            connections: fastify.reservationEvents.getConnectionCount(),
          },
          "SSE client disconnected"
        );
      };
      request.raw.on("close", cleanup);

      // TEST-ONLY: automatically close after a fixed delay to allow app.inject to complete.
      // The testClose param is a boolean flag — its value is ignored to prevent
      // user-controlled data from flowing into setTimeout (CodeQL js/resource-exhaustion).
      if (process.env.NODE_ENV === "test" && testClose) {
        const TEST_CLOSE_TIMEOUT_MS = 50;
        setTimeout(() => {
          cleanup();
          if (!reply.raw.writableEnded) {
            reply.raw.end();
          }
        }, TEST_CLOSE_TIMEOUT_MS);
      }
    }
  );
}
