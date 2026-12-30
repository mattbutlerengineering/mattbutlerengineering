import { z } from "zod";
import type { Deposit, DepositStatusView, OwedRefund } from "@mbe/types";
import { DepositSchema, depositEndpoints, depositStatusEndpoints } from "@mbe/types";
import { ApiValidationError, type ApiClient } from "./client.js";

const DEPOSIT_BASE_PATH = "/api/v1/deposits";

const depositListSchema = z.array(DepositSchema);

export interface CreateDepositRequest {
  reservationId: string;
  amountCents: number;
  currency?: string;
}

/** The three back-office deposit state transitions. */
export type DepositTransition = "capture" | "refund" | "forfeit";

/**
 * `GET /deposits` answers one union (a deposit, a list, or null) for both of its
 * selectors, so each reader narrows the answer to the shape its selector yields.
 */
function narrow<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new ApiValidationError(parsed.error, "GET", DEPOSIT_BASE_PATH);
  return parsed.data;
}

/**
 * Deposit resource: the single seam for reading and money-moving a
 * reservation's deposit. `create` collects a deposit and `get` reads one back;
 * `capture`, `refund`, and `forfeit` are named conveniences over the generic
 * `transition(id, action)`, mirroring the server's shared transition handler.
 * Each method runs the endpoint definition the route in
 * `services/reservations/src/routes/deposits.ts` is registered from, and
 * unwraps the `{ data: Deposit }` envelope behind the seam.
 */
export class DepositsClient {
  constructor(private client: ApiClient) {}

  /**
   * Create (collect) a deposit for a reservation.
   */
  async create(data: CreateDepositRequest): Promise<Deposit> {
    return (await this.client.call(depositEndpoints.create, { body: data })).data;
  }

  /**
   * Read a single deposit by id.
   */
  async get(id: string): Promise<Deposit> {
    return (await this.client.call(depositEndpoints.get, { params: { id } })).data;
  }

  /**
   * Operator visibility: look up a reservation's deposit, or `null` if the
   * reservation has none yet (a reservation with no deposit is a normal
   * state, not an error).
   */
  async getByReservation(reservationId: string): Promise<Deposit | null> {
    const { data } = await this.client.call(depositEndpoints.lookup, { query: { reservationId } });
    return narrow(DepositSchema.nullable(), data);
  }

  /**
   * Venue-member read of a reservation's deposit (#9558): the narrow, allowlisted
   * view (no Stripe ids), open to any venue member rather than platform admins
   * only. `null` when the reservation has no deposit.
   */
  async getStatusByReservation(reservationId: string): Promise<DepositStatusView | null> {
    return (await this.client.call(depositStatusEndpoints.get, { params: { id: reservationId } }))
      .data;
  }

  /**
   * Deposit-exposure dashboard: list every deposit for a venue's
   * reservations on a given date.
   */
  async listByVenueAndDate(venueId: string, date: string): Promise<Deposit[]> {
    const { data } = await this.client.call(depositEndpoints.lookup, { query: { venueId, date } });
    return narrow(depositListSchema, data);
  }

  /**
   * Capture (apply) a held deposit — charges the card.
   */
  async capture(id: string): Promise<Deposit> {
    return this.transition(id, "capture");
  }

  /**
   * Refund a held deposit — releases the authorization.
   */
  async refund(id: string): Promise<Deposit> {
    return this.transition(id, "refund");
  }

  /**
   * Forfeit a held deposit — captures it as a no-show/late-cancel fee.
   */
  async forfeit(id: string): Promise<Deposit> {
    return this.transition(id, "forfeit");
  }

  /**
   * Send again a refund that failed later at the guest's bank. Sends nothing when nothing is owed.
   */
  async retryRefund(id: string): Promise<Deposit> {
    return (await this.client.call(depositEndpoints.retryRefund, { params: { id } })).data;
  }

  /**
   * Record that the venue gave the guest what is owed outside Stripe, so it is never sent again.
   */
  async settleRefund(id: string, refundOwedCents: number): Promise<Deposit> {
    return (
      await this.client.call(depositEndpoints.settleRefund, {
        params: { id },
        body: { refundOwedCents },
      })
    ).data;
  }

  /**
   * The venue's bookings whose guest is still owed a deposit refund.
   */
  async listOwedRefunds(venueId: string): Promise<OwedRefund[]> {
    return (await this.client.call(depositEndpoints.owedRefunds, { query: { venueId } })).data;
  }

  /**
   * Run a back-office deposit state transition (`capture` | `refund` | `forfeit`).
   */
  async transition(id: string, action: DepositTransition): Promise<Deposit> {
    return (await this.client.call(depositEndpoints[action], { params: { id } })).data;
  }
}
