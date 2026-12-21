/**
 * Staff-facing waitlist, declared once (#9657): add, list, read, notify, seat,
 * cancel and expire. A venue is named by the body, the list's `venueId` query or
 * the entry (`:id`).
 *
 * The error statuses are the ones the hand-written routes declared, so their
 * problem bodies still go through the `Error#` serializer.
 */
import { z } from "zod";
import { defineEndpoint, problem } from "./define.js";
import {
  CreateWaitlistBodySchema,
  ListWaitlistQuerySchema,
} from "../schemas/reservation-requests.js";
import { WaitlistEntrySchema } from "../schemas/waitlist.js";

export const WAITLIST_PREFIX = "/api/v1/waitlist";

/** Staff-facing time-based waitlist route prefix (ADR-042), sharing the API version root. */
export const TIME_WAITLIST_PREFIX = `${WAITLIST_PREFIX.slice(0, -"/waitlist".length)}/time-waitlist`;

const ENTRY_PATH = `${WAITLIST_PREFIX}/:id` as const;

const entryParams = z.object({ id: z.string() });
const entryBody = z.object({ data: WaitlistEntrySchema });

const entryNotFound = problem("Waitlist entry not found");

/** The by-id transitions answer the updated entry or the not-found problem. */
const transitionResponses = (description: string) =>
  ({
    200: { description, body: entryBody },
    404: entryNotFound,
  }) as const;

/**
 * notify's 409: a real RFC 7807 problem (ADR-008), with `code` as the
 * extension member (Section 3.2) distinguishing why the atomic transition
 * didn't happen — another host's notify already won the race, or the entry
 * stopped waiting for some other reason (#12443).
 */
const notifyConflictBody = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string().optional(),
  code: z.enum(["already-notified", "not-waiting"]),
});

/**
 * notify's 502 / 503 RFC 7807 problem bodies (#12989): distinguish missing SMS
 * configuration (nothing mutated or sent) from a provider delivery failure
 * (entry reverted to `waiting`).
 */
const notifySmsErrorBody = <Code extends string>(code: Code) =>
  z.object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    instance: z.string().optional(),
    code: z.literal(code),
  });

export const waitlistEndpoints = {
  create: defineEndpoint({
    method: "POST",
    path: WAITLIST_PREFIX,
    body: CreateWaitlistBodySchema,
    responses: {
      201: { description: "Waitlist entry created", body: entryBody },
      400: problem("Invalid request body or phone number"),
      500: problem("Internal server error"),
    },
  }),
  list: defineEndpoint({
    method: "GET",
    path: WAITLIST_PREFIX,
    query: ListWaitlistQuerySchema,
    responses: {
      200: {
        description: "Active waitlist entries with live wait estimates",
        body: z.object({ data: z.array(WaitlistEntrySchema) }),
      },
      400: problem("Missing venueId"),
    },
  }),
  get: defineEndpoint({
    method: "GET",
    path: ENTRY_PATH,
    params: entryParams,
    responses: {
      200: { description: "Waitlist entry found", body: entryBody },
      404: entryNotFound,
    },
  }),
  notify: defineEndpoint({
    method: "PUT",
    path: `${ENTRY_PATH}/notify`,
    params: entryParams,
    responses: {
      ...transitionResponses("Guest notified, claim window scheduled"),
      409: {
        description: "Entry is no longer waiting; nothing was sent",
        body: notifyConflictBody,
      },
      502: {
        description: "SMS delivery failed; entry reverted to waiting",
        body: notifySmsErrorBody("sms-delivery-failed"),
      },
      503: {
        description: "SMS notifications are not configured; nothing was sent",
        body: notifySmsErrorBody("sms-not-configured"),
      },
    },
  }),
  seat: defineEndpoint({
    method: "PUT",
    path: `${ENTRY_PATH}/seat`,
    params: entryParams,
    responses: transitionResponses("Entry marked seated"),
  }),
  cancel: defineEndpoint({
    method: "PUT",
    path: `${ENTRY_PATH}/cancel`,
    params: entryParams,
    responses: transitionResponses("Entry cancelled"),
  }),
  expire: defineEndpoint({
    method: "PUT",
    path: `${ENTRY_PATH}/expire`,
    params: entryParams,
    responses: transitionResponses("Entry marked expired"),
  }),
};
