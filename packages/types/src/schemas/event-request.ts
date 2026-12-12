import { z } from "zod";

/** Budget bands a guest can pick on the event request form; labels live in the widget catalogs. */
export const EVENT_REQUEST_BUDGET_BANDS = [
  "under_1k",
  "1k_to_2_5k",
  "2_5k_to_5k",
  "over_5k",
] as const;

/**
 * Body of the public "request an event" form, for a party larger than the venue
 * maximum (The Big Table, #11562). The venue comes from the URL slug, never the body.
 */
export const EventRequestBodySchema = z.object({
  guestName: z.string().max(200).regex(/\S/),
  guestEmail: z.email().max(320),
  guestPhone: z.string().max(40).optional(),
  partySize: z.number().int().min(1).max(10_000),
  requestedDate: z.iso.date(),
  occasion: z.string().max(100).optional(),
  budgetBand: z.enum(EVENT_REQUEST_BUDGET_BANDS).optional(),
  notes: z.string().max(2000).optional(),
});

export const EventRequestResultSchema = z.object({
  id: z.string(),
  status: z.literal("NEW"),
});

export type EventRequestBody = z.infer<typeof EventRequestBodySchema>;
export type EventRequestResult = z.infer<typeof EventRequestResultSchema>;
