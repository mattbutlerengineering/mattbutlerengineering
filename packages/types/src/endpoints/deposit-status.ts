/**
 * The venue-member read of a reservation's deposit (#9558), declared once
 * (#9657). The 200 body is the `DepositStatusViewSchema` allowlist: no deposit
 * id, `stripe*` key or payment detail. `data` is null when there is no deposit.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import { DepositStatusViewSchema } from "../schemas/reservation.js";

export const RESERVATION_DEPOSIT_STATUS_PATH = "/api/v1/reservations/:id/deposit-status";

export const depositStatusEndpoints = {
  get: defineEndpoint({
    method: "GET",
    path: RESERVATION_DEPOSIT_STATUS_PATH,
    params: z.object({ id: z.string() }),
    responses: {
      200: {
        description: "The deposit status, or null when there is no deposit",
        body: z.object({ data: DepositStatusViewSchema.nullable() }),
      },
      401: problem("Authentication required"),
      403: problem("No access to the reservation's venue"),
      404: problem("Reservation not found"),
    },
  }),
};
