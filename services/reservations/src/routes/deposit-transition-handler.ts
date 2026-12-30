import type { FastifyRequest } from "fastify";
import { createProblemDetails, depositEndpoints, type EndpointRouteGeneric } from "@mbe/types";
import {
  DepositAlreadyCapturedError,
  DepositConcurrentUpdateError,
  DepositTransitionError,
  DepositWrittenOffUncollectableError,
  type DepositService,
} from "../services/deposit.js";
import { depositToWire } from "./deposit-wire.js";
import { venueScoped } from "./venue-scope.js";
import { PARTY_WAS_SEATED_DETAIL } from "../services/party-came.js";
import { staffActor, type ReservationEventActor } from "../services/reservation-events.js";
import type { StaffRefusalCode } from "../services/booking-refusal.js";
import type { Deposit } from "../generated/prisma/index.js";

/**
 * Factory for the capture/refund/forfeit route handlers, which all share the
 * same resolve venue → load → 404-if-missing → try transition →
 * 422-on-DepositTransitionError shape. `transition` is the deposit-service
 * call specific to the route (apply, refund, forfeit).
 *
 * Venue scoping (ADR-026, issue #5382 / #5369 PR 7): these routes are
 * addressed only by an opaque deposit id. `venueScoped` resolves the venue
 * through the `SECURITY DEFINER` `app_resolve_venue_id('deposit', id)` — a
 * join to the deposit's own reservation performed inside the resolver's own
 * definer body, not a prior unscoped Prisma read — and both the deposit load
 * and the transition then run inside that context, so every statement the
 * state machine issues — the compare-and-swap write included — is covered by
 * the `deposit_isolation` policy instead of running venue-less (ADR-026 §4
 * default-deny, i.e. silently invisible under `FORCE ROW LEVEL SECURITY`).
 *
 * An unresolvable venue (deposit or its reservation deleted, or
 * `venue_id IS NULL`) FAILS CLOSED with the same 404 a missing deposit gets:
 * the deposit is not addressable within any venue scope, and this is a
 * payment surface — the refusal happens before the state machine runs, so no
 * DB write and no Stripe call can have happened. `transition` itself is
 * untouched; its ordering and idempotency keys are entirely the deposit
 * service's, unchanged.
 */
/** The capture/refund/forfeit routes' generic, shared with `./deposits.ts`. */
export type DepositTransitionRoute = EndpointRouteGeneric<typeof depositEndpoints.refund>;

export function depositTransitionHandler(
  deposits: DepositService,
  transition: (
    id: string,
    actor: ReservationEventActor,
    request: FastifyRequest
  ) => Promise<Deposit>,
  /** Given by the routes that keep the guest's money: staff confirm it for a party that came. */
  partyCame?: (reservationId: string) => Promise<boolean>
) {
  return venueScoped<DepositTransitionRoute, Deposit>(
    {
      venue: {
        entity: "deposit",
        key: (request) => request.params.id,
        // A hold's deposit (ADR-040) is not a staff-visible deposit until it is confirmed.
        load: async (id: string) => {
          const deposit = await deposits.getById(id);
          return deposit?.reservationId ? deposit : null;
        },
        notFound: "Deposit not found",
      },
    },
    async (request, reply, { entity: deposit }) => {
      if (
        partyCame &&
        deposit.reservationId &&
        !depositEndpoints.capture.query.parse(request.query).despiteSeating &&
        (await partyCame(deposit.reservationId))
      ) {
        const code: StaffRefusalCode = "party-was-seated";
        return reply.code(409).send(
          createProblemDetails(409, "Conflict", PARTY_WAS_SEATED_DETAIL, undefined, undefined, {
            code,
          })
        );
      }
      try {
        const actor = staffActor(request.user?.id, request.actedVia);
        return {
          data: depositToWire(await transition(request.params.id, actor, request)),
        };
      } catch (err) {
        const refuse = (status: 409 | 422, title: string, code: StaffRefusalCode, error: Error) =>
          reply
            .code(status)
            .send(
              createProblemDetails(status, title, error.message, undefined, undefined, { code })
            );
        if (err instanceof DepositTransitionError) {
          // A repeat capture/refund/forfeit on a deposit already in that
          // terminal state is a conflict with its current state, not an
          // unprocessable request: it made no second Stripe call (#11899).
          // Every terminal state here has no outgoing transitions, so
          // `from === to` can only mean "already there" — never a genuinely
          // invalid cross-state transition, which keeps the generic 422
          // below for everything else.
          return err.from === err.to
            ? refuse(409, "Conflict", "deposit-already-done", err)
            : refuse(422, "Unprocessable Entity", "deposit-not-possible", err);
        }
        if (err instanceof DepositWrittenOffUncollectableError) {
          return refuse(422, "Unprocessable Entity", "deposit-not-possible", err);
        }
        if (err instanceof DepositConcurrentUpdateError) {
          return refuse(409, "Conflict", "deposit-changed", err);
        }
        if (err instanceof DepositAlreadyCapturedError) {
          return refuse(409, "Conflict", "deposit-already-charged", err);
        }
        throw err;
      }
    }
  );
}
