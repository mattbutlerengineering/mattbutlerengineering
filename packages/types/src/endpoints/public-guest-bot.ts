/**
 * Public Guest Concierge Bot endpoint contract (#12949).
 * Served internally by `services/agent` under the agent ingress prefix so DO App Platform
 * ingress routes it without modifying Pulumi rules (ADR-011); the edge worker
 * rewrites external `POST /public/venues/:slug/bot` to this path after applying
 * `RATE_LIMIT_PUBLIC`.
 */
import { defineEndpoint, problem } from "./define.js";
import {
  PUBLIC_GUEST_BOT_INTERNAL_PATH,
  PublicGuestBotParamsSchema,
  PublicGuestBotRequestSchema,
  PublicGuestBotResponseSchema,
} from "../schemas/public-guest-bot.js";

export const publicGuestBotEndpoints = {
  ask: defineEndpoint({
    method: "POST",
    path: PUBLIC_GUEST_BOT_INTERNAL_PATH,
    params: PublicGuestBotParamsSchema,
    body: PublicGuestBotRequestSchema,
    responses: {
      200: { body: PublicGuestBotResponseSchema },
      400: problem(),
      403: problem(),
      404: problem(),
      429: problem(),
      502: problem(),
      503: problem(),
    },
  }),
};
