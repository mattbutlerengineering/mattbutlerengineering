/// <reference types="@fastify/rate-limit" />
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "@mbe/auth/fastify";
import { createProblemDetails } from "@mbe/types";
import { createAgentApiClient } from "./gen-agent.js";
import type { ApiClient } from "./gen-tool-support.js";
import { GUESTS_TOLD_REASON, undoWindowOpen } from "./gen-undo-window.js";
import {
  defaultUndoTokenStore,
  type UndoSnapshot,
  type UndoTokenStore,
} from "../lib/gen-undo-store.js";

/** Same prefix as the chat route, so the ingress already sends it to agent-api. */
const API_PREFIX = "/api";
const UNDO_PATH = `${API_PREFIX}/gen/agent/undo`;
/** Undo is one click and cheap to retry, but it is a write: cap it per user. */
export const UNDO_RATE_LIMIT = { max: 20, timeWindow: "1 minute" } as const;
/** The API's page-size ceiling; the undoable change is always among the newest. */
const HISTORY_LIMIT = 100;

const UndoBodySchema = z
  .object({
    venueId: z.string().min(1).max(128),
    changeId: z.string().min(1).max(128).optional(),
    undoToken: z.string().min(1).max(128).optional(),
  })
  .refine((data) => Boolean(data.changeId || data.undoToken), {
    message: "venueId and changeId (or undoToken) are required.",
  });

export interface GenAgentUndoOptions {
  /** Test seam: the api-client for the caller's token. */
  readonly createApi?: (token: string) => ApiClient;
  /** Test seam: the clock. */
  readonly now?: () => number;
  /** Test seam: store for snapshot-backed undo tokens (`update_table_status`, `modify_reservation`). */
  readonly undoStore?: UndoTokenStore;
}

const conflict = (reply: FastifyReply, slug: string, title: string, detail: string) =>
  reply.code(409).send(createProblemDetails(409, title, detail, `/errors/${slug}`));

const notFound = (reply: FastifyReply) =>
  reply
    .code(404)
    .send(
      createProblemDetails(404, "Not Found", "That change was not found.", "/errors/not-found")
    );

const problemOf = (err: unknown): { status?: number; code?: string } =>
  (err as { problemDetails?: { status?: number; code?: string } } | null)?.problemDetails ?? {};

/** The API's own refusals of a revert, in the route's vocabulary. */
function refuseRevert(reply: FastifyReply, err: unknown) {
  const { status, code } = problemOf(err);
  if (status === 403 || status === 404) return notFound(reply);
  if (code === "already-reverted") return alreadyUndone(reply);
  if (code === "guests-notified") return guestsTold(reply);
  if (code === "not-revertable") return notRevertableReply(reply);
  if (code === "superseded") return supersededReply(reply);
  if (status === 409) {
    return conflict(
      reply,
      "undo-conflict",
      "Conflict",
      "The schedule changed while undoing. Check it and try again."
    );
  }
  return reply
    .code(502)
    .send(createProblemDetails(502, "Bad Gateway", "We couldn't undo that. Nothing was changed."));
}

const alreadyUndone = (reply: FastifyReply) =>
  conflict(reply, "already-undone", "Already Undone", "That change was already undone.");
/** `code` says why in one word, so the app can say it in the reader's language (#14652). */
const notUndoable = (reply: FastifyReply, detail: string, code?: string) =>
  reply.code(409).send(
    createProblemDetails(409, "Not Undoable", detail, "/errors/not-undoable", undefined, {
      ...(code ? { code } : {}),
    })
  );
const guestsTold = (reply: FastifyReply) =>
  notUndoable(reply, GUESTS_TOLD_REASON, "guests-notified");
const supersededReply = (reply: FastifyReply) =>
  notUndoable(reply, "A newer change was made, so this one can't be undone.", "superseded");
const notRevertableReply = (reply: FastifyReply) =>
  notUndoable(reply, "This change was saved before the schedule fold and can't be undone.");

/** A field's value in one form, however the API wrote it: "no notes" is null or empty. */
function comparable(field: string, value: unknown): unknown {
  if (value === undefined || value === null || value === "") return null;
  if (field === "date") return String(value).slice(0, 10);
  if (field === "startTime" || field === "endTime") return Date.parse(String(value));
  return value;
}

/** A booking that ended after the write, one way or another: nothing on it is put back. */
const CLOSED_STATUSES: ReadonlySet<string> = new Set(["CANCELLED", "NO_SHOW", "COMPLETED"]);

/** True when someone changed the same thing after the write this snapshot would undo (#14652). */
async function changedSince(api: ApiClient, snapshot: UndoSnapshot): Promise<boolean> {
  if (snapshot.kind === "table_status") {
    const table = await api.tables.get(snapshot.tableId);
    // Any later write counts: cleared and reseated, it reads the same status (#14658).
    return (
      table.status !== snapshot.newStatus ||
      (snapshot.writtenAt !== undefined && table.updatedAt !== snapshot.writtenAt)
    );
  }
  const current: Readonly<Record<string, unknown>> = {
    ...(await api.reservations.get(snapshot.reservationId)),
  };
  const { status: statusThen, ...written } = snapshot.written;
  const statusNow = current["status"];
  if (statusNow !== statusThen && CLOSED_STATUSES.has(String(statusNow))) return true;
  return Object.entries(written).some(
    ([field, value]) => comparable(field, current[field]) !== comparable(field, value)
  );
}

export const genAgentUndoRoutes: FastifyPluginAsync<GenAgentUndoOptions> = async (
  fastify,
  options
) => {
  const createApi = options.createApi ?? createAgentApiClient;
  const now = options.now ?? Date.now;
  const undoStore = options.undoStore ?? defaultUndoTokenStore;

  // Per-user cap by hand after requireAuth: a route-level config.rateLimit would
  // run before request.user exists and key on the IP (gotchas-fastify.md).
  const limiter = fastify.createRateLimit({
    ...UNDO_RATE_LIMIT,
    keyGenerator: (request: FastifyRequest) => request.user?.id ?? request.ip,
  });

  fastify.post(
    UNDO_PATH,
    {
      preHandler: [
        requireAuth,
        async (request, reply) => {
          const limit = await limiter(request);
          if (limit.isAllowed || !limit.isExceeded) return;
          reply.header("Retry-After", limit.ttlInSeconds);
          return reply
            .code(429)
            .send(createProblemDetails(429, "Too Many Requests", "Too many undos. Wait a moment."));
        },
      ],
    },
    async (request, reply) => {
      const parsed = UndoBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "venueId and changeId are required."));
      }
      const authHeader = request.headers.authorization;
      const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
      if (!token) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required."));
      }
      const { venueId } = parsed.data;
      const changeId = parsed.data.undoToken ?? parsed.data.changeId!;
      // Venue isolation is the caller's own token on every call: the API answers
      // 403/404 for a venue they cannot see, and that is all this route reveals.
      const api = createApi(token);

      // Snapshot-backed undo tokens (`update_table_status`, `modify_reservation`, #12940).
      const snapshotRecord = undoStore.get(changeId);
      if (snapshotRecord) {
        if (snapshotRecord.venueId !== venueId || snapshotRecord.userId !== request.user?.id) {
          return notFound(reply);
        }
        if (snapshotRecord.reverted) return alreadyUndone(reply);
        if (!undoWindowOpen(snapshotRecord.createdAt, now())) {
          return conflict(
            reply,
            "undo-window-closed",
            "Undo Window Closed",
            "The time to undo this change has passed."
          );
        }
        const claimed = undoStore.claimRevert(changeId);
        if (claimed === "not-found") return notFound(reply);
        if (claimed === "already-reverted") return alreadyUndone(reply);

        try {
          const { snapshot } = snapshotRecord;
          if (await changedSince(api, snapshot)) {
            undoStore.releaseRevert(changeId);
            return supersededReply(reply);
          }
          if (snapshot.kind === "table_status") {
            const table = await api.tables.updateStatus(snapshot.tableId, snapshot.previousStatus);
            undoStore.completeRevert(changeId);
            request.log.info(
              { venueId, changeId, kind: snapshot.kind, tableId: snapshot.tableId },
              "agent undo"
            );
            return { data: { undone: true, kind: snapshot.kind, table } };
          }
          const reservation = await api.reservations.update(
            snapshot.reservationId,
            snapshot.previous
          );
          undoStore.completeRevert(changeId);
          request.log.info(
            { venueId, changeId, kind: snapshot.kind, reservationId: snapshot.reservationId },
            "agent undo"
          );
          return { data: { undone: true, kind: snapshot.kind, reservation } };
        } catch (err) {
          undoStore.releaseRevert(changeId);
          request.log.warn(
            { venueId, changeId, status: problemOf(err).status },
            "agent undo failed"
          );
          return refuseRevert(reply, err);
        }
      }

      let version: number;
      try {
        const history = await api.availability.listChanges(venueId, { limit: HISTORY_LIMIT });
        const change = history.items.find((item) => item.id === changeId);
        if (!change) return notFound(reply);
        if (change.revertedById) return alreadyUndone(reply);
        if (change.notifiedGuests) return guestsTold(reply);
        if (!undoWindowOpen(change.at, now())) {
          return conflict(
            reply,
            "undo-window-closed",
            "Undo Window Closed",
            "The time to undo this change has passed."
          );
        }
        if (!change.revertible) {
          const isPreFoldNewest = history.undoable === null && history.items[0]?.id === changeId;
          return isPreFoldNewest ? notRevertableReply(reply) : supersededReply(reply);
        }
        version = (await api.availability.getConfigV2(venueId)).version;
        const result = await api.availability.revertChange(venueId, changeId, version);
        request.log.info({ venueId, changeId, newChangeId: result.changeId }, "agent undo");
        return { data: result };
      } catch (err) {
        // Ids and status only: never the change text or the caller's token.
        request.log.warn({ venueId, changeId, status: problemOf(err).status }, "agent undo failed");
        return refuseRevert(reply, err);
      }
    }
  );
};
