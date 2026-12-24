/**
 * Public signed-token lifecycle endpoints for canonical future opening requests (`SlotAlert`, #13626).
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import {
  SlotAlertDeclineRequestSchema,
  SlotAlertStatusQuerySchema,
  SlotAlertStatusViewSchema,
} from "../schemas/slot-alert.js";

export const PUBLIC_SLOT_ALERTS_BASE_PATH = "/public/v1/venues/:slug/slot-alerts";

const SlugParamsSchema = z.object({
  slug: z.string().min(1).describe("Venue slug"),
});

export const slotAlertEndpoints = {
  status: defineEndpoint({
    method: "GET",
    path: `${PUBLIC_SLOT_ALERTS_BASE_PATH}/status`,
    params: SlugParamsSchema,
    query: SlotAlertStatusQuerySchema,
    responses: {
      200: {
        description: "Non-PII slot alert status",
        body: z.object({ data: SlotAlertStatusViewSchema }),
      },
      403: problem("Missing or invalid manage token"),
      404: problem("Slot alert or venue not found"),
    },
  }),
  decline: defineEndpoint({
    method: "POST",
    path: `${PUBLIC_SLOT_ALERTS_BASE_PATH}/decline`,
    params: SlugParamsSchema,
    body: SlotAlertDeclineRequestSchema.optional(),
    responses: {
      200: {
        description: "Offered slot alert declined and freed slot cascaded",
        body: z.object({ data: SlotAlertStatusViewSchema }),
      },
      400: problem("Invalid decline payload"),
      403: problem("Missing or invalid manage token"),
      404: problem("Slot alert or venue not found"),
      409: problem("Slot alert can no longer be declined"),
    },
  }),
  cancel: defineEndpoint({
    method: "DELETE",
    path: `${PUBLIC_SLOT_ALERTS_BASE_PATH}/cancel`,
    params: SlugParamsSchema,
    query: SlotAlertStatusQuerySchema,
    responses: {
      200: {
        description: "Slot alert cancelled",
        body: z.object({ data: SlotAlertStatusViewSchema }),
      },
      403: problem("Missing or invalid manage token"),
      404: problem("Slot alert or venue not found"),
      409: problem("Slot alert can no longer be cancelled"),
    },
  }),
};
