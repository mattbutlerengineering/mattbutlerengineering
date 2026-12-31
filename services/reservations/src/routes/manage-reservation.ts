import type { FastifyPluginAsync } from "fastify";
import {
  createProblemDetails,
  groupRecognitionEndpoints,
  type EndpointRouteGeneric,
} from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { serializeManagedReservation } from "../services/serializers.js";
import { loadVenueCancellation } from "../services/manage-rebook.js";
import { countGuestSignals } from "../services/guest-signal.js";
import { nightOfVenueFields } from "../services/night-of-venue.js";
import { venueTimeUpgradeService } from "../services/venue-time-upgrade.js";
import { getTimeUpgradeEligibility } from "../services/time-upgrade-authorization.js";
import {
  getGroupGuestConsentStatus,
  grantGroupGuestConsent,
  resolveVenueGroupForConsent,
  revokeGroupGuestConsent,
} from "../services/group-guest-consent.js";
import { manageTokenScoped } from "./manage-token-scope.js";
import { reservationNotFoundProblem } from "./load-reservation-for-manage.js";
import { generateManageToken } from "../services/manage-token.js";
import { partyCame } from "../services/party-came.js";

const getConsentEndpoint = groupRecognitionEndpoints.get;
const enableConsentEndpoint = groupRecognitionEndpoints.enable;
const revokeConsentEndpoint = groupRecognitionEndpoints.revoke;

export const manageReservationRoutes: FastifyPluginAsync = async (fastify) => {
  const { venueService, depositService } = fastify.services;

  fastify.get<{ Querystring: { token?: string } }>(
    "/public/v1/reservations/manage",
    {
      config: {
        rateLimit: { max: 10, timeWindow: "1 minute" },
      },
    },
    // ADR-026 §3.3 item 4: the scope verifies the token, resolves the venue
    // and loads the reservation once, inside that venue's RLS context.
    manageTokenScoped(
      { missing: (reply) => reply.status(404).send(reservationNotFoundProblem()) },
      async (_request, reply, { venueId, reservation }) => {
        const venue = await venueService.getById(venueId);
        const depositRecord = await depositService.getByReservationId(reservation.id);
        const deposit = depositRecord
          ? {
              status: depositRecord.status,
              amountCents: depositRecord.amountCents,
              currency: depositRecord.currency,
              refundAmountCents: depositRecord.refundAmountCents ?? null,
              postCaptureRefundCents: depositRecord.postCaptureRefundCents ?? null,
              upgradeFeeChargedCents: depositRecord.upgradeFeeChargedCents ?? null,
            }
          : null;
        const loaded = await loadVenueCancellation(reservation, venueId);
        // The new booking belongs to the same guest, so the same email signs its
        // token ("" for a phone-only guest, like the closure notice runtime).
        const venueCancellation = loaded?.rebooked
          ? {
              ...loaded,
              rebooked: {
                startTime: loaded.rebooked.startTime,
                manageToken: generateManageToken(
                  loaded.rebooked.reservationId,
                  reservation.guestEmail ?? ""
                ),
              },
            }
          : loaded;

        const timeUpgrade = await venueTimeUpgradeService.getManagedSummary({
          venueId,
          reservationId: reservation.id,
        });
        const timeUpgradeEligibility = await getTimeUpgradeEligibility({
          venueId,
          reservationId: reservation.id,
          ...(timeUpgrade?.status === "active"
            ? { targetStartTime: timeUpgrade.targetStartTime }
            : {}),
        });

        return reply.status(200).send({
          data: {
            reservation: serializeManagedReservation(reservation),
            deposit,
            // Only a deposit can lose a fee, so only it pays for the history read.
            partyCame: depositRecord !== null && (await partyCame(reservation)),
            venueCancellation,
            timeUpgrade,
            timeUpgradeEligibility,
            // Only a confirmed booking can signal, so only it pays for the history read.
            guestSignals:
              reservation.status === "CONFIRMED"
                ? await countGuestSignals(reservation.id, reservation.startTime)
                : { late: 0, arrived: 0 },
            venue: venue
              ? {
                  id: venue.id,
                  name: venue.name,
                  slug: venue.slug,
                  ianaTimezone: venue.ianaTimezone,
                  phone: venue.settings?.phone,
                  modificationCutoffHours: venue.settings?.guestModificationCutoffHours ?? null,
                  maxPartySizeChange: venue.settings?.guestMaxPartySizeChange ?? null,
                  ...nightOfVenueFields(venue.settings),
                  // Null when unset, not omitted. A string-only client schema rejects
                  // that null and the manage page fails closed on an otherwise valid 200.
                  tonightNote: nightOfVenueFields(venue.settings).tonightNote ?? null,
                }
              : null,
          },
        });
      }
    )
  );

  registerEndpoint(fastify, getConsentEndpoint, {
    docs: {
      summary: "Get cross-venue group recognition consent status (public, manage token)",
      tags: ["Public"],
    },
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    handler: manageTokenScoped<EndpointRouteGeneric<typeof getConsentEndpoint>>(
      { missing: (reply) => reply.status(404).send(reservationNotFoundProblem()) },
      async (_request, reply, { venueId, reservation }) => {
        const status = await getGroupGuestConsentStatus({
          venueId,
          guestEmail: reservation.guestEmail,
        });
        return reply.status(200).send({ data: status });
      }
    ),
  });

  registerEndpoint(fastify, enableConsentEndpoint, {
    docs: {
      summary: "Opt in to cross-venue group recognition (public, manage token)",
      tags: ["Public"],
    },
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    handler: manageTokenScoped<EndpointRouteGeneric<typeof enableConsentEndpoint>>(
      { missing: (reply) => reply.status(404).send(reservationNotFoundProblem()) },
      async (_request, reply, { venueId, reservation }) => {
        const email = reservation.guestEmail?.trim() ?? "";
        if (!email) {
          return reply
            .status(409)
            .send(
              createProblemDetails(
                409,
                "Email Required",
                "An email address on the reservation is required to opt in to group recognition"
              )
            );
        }

        const group = await resolveVenueGroupForConsent(venueId);
        if (!group || !group.enabled) {
          return reply
            .status(409)
            .send(
              createProblemDetails(
                409,
                "Group Recognition Disabled",
                "Cross-venue recognition is not enabled for this venue"
              )
            );
        }

        const granted = await grantGroupGuestConsent({
          venueGroupId: group.venueGroupId,
          guestEmail: email,
        });
        return reply.status(200).send({
          data: {
            available: true,
            groupName: group.groupName,
            consented: true,
            consentedAt: granted.consentedAt,
            revokedAt: granted.revokedAt,
          },
        });
      }
    ),
  });

  registerEndpoint(fastify, revokeConsentEndpoint, {
    docs: {
      summary: "Revoke cross-venue group recognition consent (public, manage token)",
      tags: ["Public"],
    },
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    handler: manageTokenScoped<EndpointRouteGeneric<typeof revokeConsentEndpoint>>(
      { missing: (reply) => reply.status(404).send(reservationNotFoundProblem()) },
      async (_request, reply, { venueId, reservation }) => {
        const email = reservation.guestEmail?.trim() ?? "";
        const group = email ? await resolveVenueGroupForConsent(venueId) : null;
        if (!email || !group) {
          return reply.status(200).send({
            data: {
              available: false,
              groupName: null,
              consented: false,
              consentedAt: null,
              revokedAt: null,
            },
          });
        }

        await revokeGroupGuestConsent({
          venueGroupId: group.venueGroupId,
          guestEmail: email,
        });
        const status = await getGroupGuestConsentStatus({ venueId, guestEmail: email });
        return reply.status(200).send({ data: status });
      }
    ),
  });
};
