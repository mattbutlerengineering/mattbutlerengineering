import { PassThrough } from "node:stream";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import {
  createProblemDetails,
  ExportGuestsQuerySchema,
  GUEST_CONTACT_REQUIRED_MESSAGE,
  guestsEndpoints,
  hasGuestContact,
} from "@mbe/types";
import { parsePaginationQuery } from "@mbe/database";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import {
  cooldownDetail,
  defaultWinBackDeps,
  sendWinBack,
  wentOut,
  type WinBackResult,
} from "../services/win-back.js";
import { guestHasUpcomingBooking, winBackStatusFor } from "../services/win-back-store.js";
import { resolveManageBaseUrl } from "../config/manage-base-url.js";
import { listMembers, revokeMember } from "../services/guest-membership.js";
import { inviteRegular, toGuestMember } from "../services/member-invite.js";
import { streamGuestCsv } from "../services/guest-export.js";
import { venueScoped } from "./venue-scope.js";
import { staffFailureProblem } from "./booking-refusal.js";

const CONTACT_REQUIRED = staffFailureProblem({
  status: 400,
  title: "Bad Request",
  detail: GUEST_CONTACT_REQUIRED_MESSAGE,
  code: "guest-contact-required",
});

/** Writes one chunk and waits for `drain` when the client is slower than the database. */
function writeWithBackpressure(stream: PassThrough, chunk: string): Promise<void> {
  if (chunk === "" || stream.write(chunk)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onClose = () => reject(new Error("client closed the export early"));
    stream.once("close", onClose);
    stream.once("drain", () => {
      stream.off("close", onClose);
      resolve();
    });
  });
}

/**
 * 404 `detail` for a guest addressed by `:id`. `venueScoped` resolves the
 * guest's venue once (a non-member, or anyone probing an unknown id without
 * admin, gets 403, never leaking existence) and runs the handler inside that
 * venue's RLS context.
 */
const GUEST_NOT_FOUND = "Guest not found";

/**
 * The refusal a win-back that did not go out answers with, or `null` when it was sent or
 * skipped. 409: a repeat inside the cooldown. 424: the send was refused or impossible, the claim
 * is released and nothing went out, so the caller may try again.
 */
function winBackProblem(
  result: WinBackResult,
  guestName: string,
  timeZone: string
): { status: 409 | 424; title: string; detail: string; extension: Record<string, unknown> } | null {
  switch (result.status) {
    case "cooldown":
      return {
        status: 409,
        title: "Conflict",
        detail: cooldownDetail(guestName, result, timeZone),
        extension: {
          code: wentOut(result) ? "win-back-sent-recently" : "win-back-tried-recently",
        },
      };
    case "failed":
      return {
        status: 424,
        title: "Failed Dependency",
        detail: `The provider rejected the win-back message to ${guestName}. Nothing was sent. You can try again.`,
        extension: { code: "win-back-rejected" },
      };
    case "unavailable":
      return {
        status: 424,
        title: "Failed Dependency",
        detail: `Email sending isn't set up here, so the win-back message to ${guestName} was not sent. Nothing was sent.`,
        extension: { code: "win-back-unavailable" },
      };
    default:
      return null;
  }
}

export const guestRoutes: FastifyPluginAsync = async (fastify) => {
  const { guestService, venueService } = fastify.services;

  // List guests for a venue
  registerEndpoint(fastify, guestsEndpoints.list, {
    docs: {
      summary: "List guests for a venue",
      operationId: "listGuests",
      description:
        "Retrieve a paginated list of guests for a specific venue. Requires authentication.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, _reply, { venueId }) => {
      const { page, limit } = parsePaginationQuery(request.query);
      return guestService.list(venueId, page, limit);
    }),
  });

  // Search guests
  registerEndpoint(fastify, guestsEndpoints.search, {
    docs: {
      summary: "Search guests",
      operationId: "searchGuests",
      description: "Search guests by name, email, phone, or filter by tags and visit history.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
      const { query, tags, hasNotVisitedInDays } = request.query;

      // Anchored so parseInt can't turn "5abc" or "-5" into a false positive
      // (same pattern as availability.ts's duration check). Capped well under
      // the ~100M-day range Date can represent: guest.ts's search() subtracts
      // this value from today via cutoffDate.setDate(), and an uncapped huge
      // value overflows that into an Invalid Date instead of a clean 400.
      if (
        hasNotVisitedInDays &&
        (!/^\d+$/.test(hasNotVisitedInDays) || parseInt(hasNotVisitedInDays, 10) > 36500)
      ) {
        return reply
          .code(400)
          .send(
            createProblemDetails(
              400,
              "Bad Request",
              "Invalid hasNotVisitedInDays. Must be a non-negative integer no greater than 36500."
            )
          );
      }

      return guestService.search({
        venueId,
        query,
        tags: tags ? tags.split(",") : undefined,
        hasNotVisitedInDays: hasNotVisitedInDays ? parseInt(hasNotVisitedInDays, 10) : undefined,
      });
    }),
  });

  // Consent-aware guest CSV export (#13704): owners and managers only.
  registerEndpoint(fastify, guestsEndpoints.export, {
    docs: {
      summary: "Export guests as CSV",
      operationId: "exportGuestsCsv",
      description:
        "Streams the venue's guests as an RFC 4180 CSV attachment. Owner or manager only. Cells are neutralized against spreadsheet formula injection; `marketingOptIn` follows the contact policy and `marketingOnly=true` omits guests who may not receive marketing. No internal ids, notes or tokens are included.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      { venue: "query", access: "manager" },
      async (request, reply, { venueId }) => {
        const { segment, marketingOnly } = ExportGuestsQuerySchema.parse(request.query);
        const body = new PassThrough();
        // The endpoint types its 200 as `string`; a stream is what actually goes out.
        (reply as unknown as FastifyReply)
          .header("content-type", "text/csv; charset=utf-8")
          .header(
            "content-disposition",
            `attachment; filename="guests-${new Date().toISOString().slice(0, 10)}.csv"`
          )
          .header("cache-control", "no-store")
          .send(body);
        try {
          // Produced inside the venue context so every batch read stays under RLS.
          const { rowCount } = await streamGuestCsv({
            batches: guestService.exportBatches(venueId),
            write: (chunk) => writeWithBackpressure(body, chunk),
            segment,
            marketingOnly: marketingOnly === "true",
          });
          body.end();
          // Non-PII audit trail: who, where, what shape, how many. Never names or contacts.
          request.log.info(
            {
              audit: "guest.export",
              venueId,
              actorId: request.user?.id ?? null,
              segment,
              marketingOnly: marketingOnly === "true",
              rowCount,
            },
            "guest export downloaded"
          );
        } catch (error) {
          body.destroy(error instanceof Error ? error : new Error("guest export failed"));
          request.log.error({ err: error, venueId }, "guest export failed");
        }
        return reply;
      }
    ),
  });

  // Get guest segments
  registerEndpoint(fastify, guestsEndpoints.getSegments, {
    docs: {
      summary: "Get guest segments",
      operationId: "getGuestSegments",
      description: "Get guest segments (VIP, At Risk, Lapsed, etc.) for a venue.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (_request, _reply, { venueId }) => {
      const segments = await guestService.getSegments(venueId);
      return { data: segments };
    }),
  });

  // Get guest by ID
  registerEndpoint(fastify, guestsEndpoints.get, {
    docs: {
      summary: "Get guest by ID",
      operationId: "getGuestById",
      description: "Retrieve a single guest by ID.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      {
        venue: {
          entity: "guest",
          key: (request) => request.params.id,
          load: (id) => guestService.getById(id),
          notFound: GUEST_NOT_FOUND,
        },
      },
      async (_request, _reply, { entity }) => ({ data: entity })
    ),
  });

  // Create guest
  registerEndpoint(fastify, guestsEndpoints.create, {
    docs: {
      summary: "Create a new guest",
      operationId: "createGuest",
      description: "Create a new guest. Requires authentication.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "body" }, async (request, reply) => {
      if (!hasGuestContact(request.body)) {
        return reply.code(400).send(CONTACT_REQUIRED);
      }
      const input = request.body;
      const duplicate = staffFailureProblem({
        status: 400,
        title: "Bad Request",
        detail: "A guest with this email or phone already exists at this venue",
        code: "guest-exists",
      });
      // The unique key misses a phone stored in an old format (#14563).
      if (input.phone && (await guestService.findByPhone(input.venueId, input.phone))) {
        return reply.code(400).send(duplicate);
      }
      try {
        const guest = await guestService.create(input);
        return reply.code(201).send({ data: guest });
      } catch (error) {
        if (error instanceof Error && error.message.includes("Unique constraint")) {
          return reply.code(400).send(duplicate);
        }
        throw error;
      }
    }),
  });

  // Find or create guest (identity resolution)
  registerEndpoint(fastify, guestsEndpoints.findOrCreate, {
    docs: {
      summary: "Find or create guest",
      operationId: "findOrCreateGuest",
      description:
        "Find existing guest by email/phone or create new one. Used for identity resolution when booking.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "body" }, async (request, reply, { venueId }) => {
      const { email, phone, name, notes, dietaryRestrictions } = request.body;
      if (!hasGuestContact({ email, phone })) {
        return reply.code(400).send(CONTACT_REQUIRED);
      }
      const guest = await guestService.findOrCreate(venueId, {
        email,
        phone,
        name,
        notes,
        dietaryRestrictions,
      });
      return { data: guest };
    }),
  });

  // Update guest
  registerEndpoint(fastify, guestsEndpoints.update, {
    docs: {
      summary: "Update a guest",
      operationId: "updateGuest",
      description: "Update guest information. Requires authentication.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      {
        venue: { entity: "guest", key: (request) => request.params.id, notFound: GUEST_NOT_FOUND },
      },
      async (request, reply, { venueId }) => {
        const { id } = request.params;
        const data = request.body;
        const taken = staffFailureProblem({
          status: 400,
          title: "Bad Request",
          detail:
            "Another guest at this venue already has this email or phone. Check it, or open that guest's profile instead.",
          code: "guest-exists",
        });
        // The unique key misses a phone stored in an old format (#14563).
        const holder = data.phone ? await guestService.findByPhone(venueId, data.phone) : null;
        if (holder && holder.id !== id) return reply.code(400).send(taken);

        let result: Awaited<ReturnType<typeof guestService.updateContactGuarded>>;
        try {
          result = await guestService.updateContactGuarded(id, data);
        } catch (error) {
          if (error instanceof Error && error.message.includes("Unique constraint"))
            return reply.code(400).send(taken);
          throw error;
        }
        if (result.kind === "email_taken") return reply.code(400).send(taken);
        if (result.kind === "no_contact") {
          return reply.code(400).send(CONTACT_REQUIRED);
        }
        if (!result.guest) {
          return reply.code(404).send(createProblemDetails(404, "Not Found", GUEST_NOT_FOUND));
        }
        return { data: result.guest };
      }
    ),
  });

  // Add staff note to guest
  registerEndpoint(fastify, guestsEndpoints.addNote, {
    docs: {
      summary: "Add a staff note to a guest",
      operationId: "addGuestNote",
      description:
        "Append a staff note to a guest profile. Notes include the authenticated user's identity and a timestamp. Staff notes are only visible on authenticated endpoints.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      {
        venue: { entity: "guest", key: (request) => request.params.id, notFound: GUEST_NOT_FOUND },
      },
      async (request, reply) => {
        const { text } = request.body;
        if (!text || text.trim().length === 0) {
          return reply.code(400).send(createProblemDetails(400, "Bad Request", "text is required"));
        }
        const createdBy = request.user?.id ?? "unknown";
        const guest = await guestService.addNote(request.params.id, text, createdBy);
        if (!guest) {
          return reply.code(404).send(createProblemDetails(404, "Not Found", GUEST_NOT_FOUND));
        }
        return reply.code(201).send({ data: guest });
      }
    ),
  });

  // Get lapsing guests for a venue (on-demand scan)
  registerEndpoint(fastify, guestsEndpoints.getLapsing, {
    docs: {
      summary: "Get lapsing guests",
      operationId: "getLapsingGuests",
      description:
        "Run lapse detection and return guests who haven't visited in > 2x their average frequency.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (_request, _reply, { venueId }) => {
      const lapsing = await guestService.scanLapsedGuests(venueId, (vid, guests) =>
        fastify.reservationEvents.emitLapsingGuests(vid, guests)
      );
      const status = await winBackStatusFor(
        venueId,
        lapsing.map((g) => g.guestId)
      );
      return {
        data: lapsing.map((g) => ({
          ...g,
          // Whole days for readers. The scan stays exact: the morning send rebuilds the visit from it.
          daysSinceLastVisit: Math.round(g.daysSinceLastVisit),
          daysOverdue: Math.round(g.daysOverdue),
          // Only a send the provider accepted; an unconfirmed claim is reported apart.
          lastWinBackAt: status.get(g.guestId)?.sentAt?.toISOString() ?? null,
          winBackAttemptedAt: status.get(g.guestId)?.attemptedAt?.toISOString() ?? null,
        })),
      };
    }),
  });

  // Send win-back message to a guest
  registerEndpoint(fastify, guestsEndpoints.sendWinBack, {
    docs: {
      summary: "Send win-back message",
      operationId: "sendGuestWinBack",
      description:
        "Send a personalized win-back message to a lapsing guest. Skipped if communicationPreference is transactional_only. Refused with 409 and code guest-booked if the guest has an upcoming booking.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      {
        venue: {
          entity: "guest",
          key: (request) => request.params.id,
          load: async (id) => {
            const guest = await guestService.getById(id);
            if (!guest) return null;
            const venue = await venueService.getById(guest.venueId);
            return {
              guest,
              venueName: venue?.name ?? guest.venueId,
              venueSlug: venue?.slug,
              timeZone: venue?.ianaTimezone ?? "UTC",
            };
          },
          notFound: GUEST_NOT_FOUND,
        },
      },
      async (request, reply, { entity }) => {
        // Before sendWinBack, so a refusal claims nothing and counts as neither sent nor attempted.
        if (await guestHasUpcomingBooking(entity.guest)) {
          return reply
            .code(409)
            .send(
              createProblemDetails(
                409,
                "Conflict",
                `${entity.guest.name} has an upcoming booking, so no win-back message was sent.`,
                undefined,
                undefined,
                { code: "guest-booked" }
              )
            );
        }
        const result = await sendWinBack(entity.guest, fastify.notificationPort, entity.venueName, {
          ...defaultWinBackDeps,
          venueSlug: entity.venueSlug,
          log: request.log,
        });
        const problem = winBackProblem(result, entity.guest.name, entity.timeZone);
        if (problem) {
          return reply
            .code(problem.status)
            .send(
              createProblemDetails(
                problem.status,
                problem.title,
                problem.detail,
                undefined,
                undefined,
                problem.extension
              )
            );
        }
        return { data: { sent: result.status === "sent" } };
      }
    ),
  });

  // Regulars Club (#9626)
  registerEndpoint(fastify, guestsEndpoints.listMembers, {
    docs: {
      summary: "List Regulars Club members",
      operationId: "listGuestMembers",
      description: "The venue's Regulars Club members with their status, newest invite first.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "query" }, async (_request, _reply, { venueId }) => {
      const rows = await listMembers({ venueId });
      return { data: rows.map((row) => toGuestMember(row, row.guest)) };
    }),
  });

  registerEndpoint(fastify, guestsEndpoints.inviteMember, {
    docs: {
      summary: "Invite a Regulars Club member",
      operationId: "inviteGuestMember",
      description:
        "Finds or creates the guest by email, activates their membership and emails the signed member link. Answers 424 when the email was not sent; the membership is kept and inviting again retries.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped({ venue: "body" }, async (request, reply, { venueId }) => {
      const venue = await venueService.getById(venueId);
      if (!venue) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "Venue not found"));
      }
      const { email, name } = request.body;
      const result = await inviteRegular(
        { venue, email, name },
        {
          guestService,
          dispatcher: fastify.notificationPort,
          baseUrl: resolveManageBaseUrl(process.env),
          log: request.log,
        }
      );
      if (result.status === "failed") {
        return reply
          .code(424)
          .send(
            createProblemDetails(
              424,
              "Failed Dependency",
              `${result.member.guestName} was added to the Regulars Club, but the invitation email was not sent. You can invite again to retry.`
            )
          );
      }
      return reply.code(201).send({ data: result.member });
    }),
  });

  registerEndpoint(fastify, guestsEndpoints.revokeMember, {
    docs: {
      summary: "Revoke a Regulars Club membership",
      operationId: "revokeGuestMember",
      description: "Revokes the guest's membership. Their member link stops working at once.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      {
        venue: { entity: "guest", key: (request) => request.params.id, notFound: GUEST_NOT_FOUND },
      },
      async (request, reply, { venueId }) => {
        const revoked = await revokeMember({ venueId, guestId: request.params.id });
        if (!revoked) {
          return reply
            .code(404)
            .send(createProblemDetails(404, "Not Found", "This guest is not an active member"));
        }
        return { data: { revoked: true } };
      }
    ),
  });

  // Delete guest
  registerEndpoint(fastify, guestsEndpoints.delete, {
    docs: {
      summary: "Delete a guest",
      operationId: "deleteGuest",
      description: "Delete a guest. Will fail if guest has reservations.",
      tags: ["Guests"],
      security: [{ bearerAuth: [] }],
    },
    preValidation: requireAuth,
    handler: venueScoped(
      {
        venue: { entity: "guest", key: (request) => request.params.id, notFound: GUEST_NOT_FOUND },
      },
      async (request, reply) => {
        const deleted = await guestService.delete(request.params.id);
        if (!deleted) {
          return reply.code(404).send(createProblemDetails(404, "Not Found", GUEST_NOT_FOUND));
        }
        return reply.code(204).send();
      }
    ),
  });
};
