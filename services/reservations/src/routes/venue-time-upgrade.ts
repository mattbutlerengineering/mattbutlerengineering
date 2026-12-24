import type { FastifyPluginAsync } from "fastify";
import {
  AcknowledgeTimeUpgradeFollowUpBodySchema,
  SetVenueTimeUpgradeModeBodySchema,
  TimeUpgradeChangesQuerySchema,
  TimeUpgradeReportQuerySchema,
  createProblemDetails,
  venueTimeUpgradeEndpoints,
} from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { validateDateString } from "@mbe/database";
import { MAX_WINDOW_DAYS, windowDays } from "../services/lost-demand-report.js";
import { venueTimeUpgradeService } from "../services/venue-time-upgrade.js";
import { venueScoped } from "./venue-scope.js";

const venueFromRouteId = { venue: { from: "params", field: "id" } } as const;
const VENUE_NOT_FOUND = "Venue not found";

function isManagingRole(role: string | null | undefined): boolean {
  return role === "owner" || role === "manager";
}

function windowProblem(from: string, to: string): string | null {
  const invalid = [validateDateString(from), validateDateString(to)].find((r) => !r.valid);
  if (invalid && !invalid.valid) return invalid.error;
  const days = windowDays(from, to);
  return days < 1 || days > MAX_WINDOW_DAYS
    ? `from must not be after to, and the window may span at most ${MAX_WINDOW_DAYS} days`
    : null;
}

/**
 * Host & operator controls for reservation time upgrades (#13124).
 *
 * - Settings / changes / report — accessible to every venue member (read-only for Hosts).
 * - Mode switch: Manager/Owner/Admin may set any mode (`DISABLED | OBSERVATION | ACTIVE`);
 *   Hosts may only pause (`DISABLED`) when `venues.host_emergency_close` is enabled.
 */
export const venueTimeUpgradeRoutes: FastifyPluginAsync = async (fastify) => {
  registerEndpoint(fastify, venueTimeUpgradeEndpoints.getSettings, {
    docs: {
      summary: "Read venue time-upgrade mode and live follow-up counts",
      operationId: "getVenueTimeUpgradeSettings",
      tags: ["Venues"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(venueFromRouteId, async (request, reply, { venueId, isAdmin }) => {
      const role = isAdmin
        ? null
        : await request.server.venueRoleLookup(request.user?.raw.sub ?? "", venueId);
      const settings = await venueTimeUpgradeService.getSettings({
        venueId,
        canManage: isAdmin || isManagingRole(role),
      });
      if (!settings) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      return { data: settings };
    }),
  });

  registerEndpoint(fastify, venueTimeUpgradeEndpoints.setMode, {
    docs: {
      summary: "Pause or change venue time-upgrade mode",
      operationId: "setVenueTimeUpgradeMode",
      description:
        "Acquires an exclusive lock on the venue row to serialize with in-flight upgrade " +
        "attempts. Pausing (`DISABLED`) stops queued and new moves while keeping existing " +
        "confirmations, guest withdrawals, and notification follow-up working.",
      tags: ["Venues"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(venueFromRouteId, async (request, reply, { venueId, isAdmin }) => {
      const role = isAdmin
        ? null
        : await request.server.venueRoleLookup(request.user?.raw.sub ?? "", venueId);
      const canManage = isAdmin || isManagingRole(role);

      const parsed = SetVenueTimeUpgradeModeBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              parsed.error.issues[0]?.message ?? "Invalid time-upgrade mode"
            )
          );
      }

      if (!canManage && parsed.data.timeUpgradeMode !== "DISABLED") {
        return reply
          .code(403)
          .send(
            createProblemDetails(
              403,
              "Forbidden",
              "Manager role required to enable or change time-upgrade mode"
            )
          );
      }

      const result = await venueTimeUpgradeService.setMode({
        venueId,
        timeUpgradeMode: parsed.data.timeUpgradeMode,
        canManage,
        isAdmin,
      });
      if (!result.ok) {
        return reply
          .status(result.status)
          .send(createProblemDetails(result.status, result.title, result.detail));
      }
      return { data: result.settings };
    }),
  });

  registerEndpoint(fastify, venueTimeUpgradeEndpoints.listChanges, {
    docs: {
      summary: "List time-upgrade changes and follow-up delivery state",
      operationId: "listVenueTimeUpgradeChanges",
      tags: ["Venues"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(venueFromRouteId, async (request, reply, { venueId }) => {
      const parsed = TimeUpgradeChangesQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              parsed.error.issues[0]?.message ?? "Invalid filter parameters"
            )
          );
      }
      const { date, reservationId, status, notificationStatus } = parsed.data;
      if (date !== undefined) {
        const dateResult = validateDateString(date);
        if (!dateResult.valid) {
          return reply.code(400).send(createProblemDetails(400, "Bad Request", dateResult.error));
        }
      }
      const changes = await venueTimeUpgradeService.listChanges({
        venueId,
        ...(date !== undefined ? { date } : {}),
        ...(reservationId !== undefined ? { reservationId } : {}),
        ...(status !== undefined ? { status } : {}),
        ...(notificationStatus !== undefined ? { notificationStatus } : {}),
      });
      return { data: changes };
    }),
  });

  registerEndpoint(fastify, venueTimeUpgradeEndpoints.getReport, {
    docs: {
      summary: "Get aggregate non-PII time-upgrade pilot outcome report",
      operationId: "getVenueTimeUpgradeReport",
      tags: ["Venues"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(venueFromRouteId, async (request, reply, { venueId }) => {
      const parsed = TimeUpgradeReportQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              parsed.error.issues[0]?.message ?? "Invalid report query parameters"
            )
          );
      }
      const { from, to } = parsed.data;
      if (Boolean(from) !== Boolean(to)) {
        return reply
          .code(400)
          .send(createProblemDetails(400, "Bad Request", "from and to must be given together"));
      }
      const window =
        from && to ? { from, to } : await venueTimeUpgradeService.defaultWindow(venueId);
      const invalid = windowProblem(window.from, window.to);
      if (invalid) {
        return reply.code(400).send(createProblemDetails(400, "Bad Request", invalid));
      }
      const report = await venueTimeUpgradeService.getReport({
        venueId,
        from: window.from,
        to: window.to,
      });
      if (!report) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", VENUE_NOT_FOUND));
      }
      return { data: report };
    }),
  });

  registerEndpoint(fastify, venueTimeUpgradeEndpoints.acknowledgeFollowUp, {
    docs: {
      summary: "Record manual host follow-up for a failed or pending time-upgrade notice",
      operationId: "acknowledgeVenueTimeUpgradeFollowUp",
      tags: ["Venues"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(venueFromRouteId, async (request, reply, { venueId }) => {
      const { authorizationId } = request.params;
      const rawBody = request.body ?? {};
      const parsed = AcknowledgeTimeUpgradeFollowUpBodySchema.safeParse(rawBody);
      if (!parsed.success) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              parsed.error.issues[0]?.message ?? "Invalid follow-up body"
            )
          );
      }

      const result = await venueTimeUpgradeService.acknowledgeFollowUp({
        venueId,
        authorizationId,
        actorId: request.user?.raw.sub ?? null,
        note: parsed.data.note,
      });
      if (!result.ok) {
        return reply
          .status(result.status)
          .send(createProblemDetails(result.status, result.title, result.detail));
      }
      return { data: result.change };
    }),
  });
};
