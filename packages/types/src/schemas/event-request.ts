import { z } from "zod";
import { isValidGuestPhone } from "./guest-phone.js";

/** Venue-local wall-clock time in 24-hour `HH:MM` format (`00:00`–`23:59`). */
export const EVENT_TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const EventTimeSchema = z.string().regex(EVENT_TIME_REGEX, "Time must be in HH:MM format");

function hhmmToMinutes(hhmm: string): number {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return hours! * 60 + minutes!;
}

const MINUTES_PER_DAY = 24 * 60;
/** An end after this hour of the next morning is a typing slip, as "8:00" for "8:00 PM" would be. */
const LATEST_NEXT_DAY_END = 6 * 60;
/** As is an end that would make the event longer than this. */
const LONGEST_OVERNIGHT_EVENT = 16 * 60;

/**
 * When an event ends, in minutes after midnight on its date: 1440 for midnight and more for the
 * early hours of the next morning. Null when `endTime` cannot be the end of it.
 */
export function eventEndMinute(startTime: string, endTime: string): number | null {
  const start = hhmmToMinutes(startTime);
  const end = hhmmToMinutes(endTime);
  if (end > start) return end;
  const nextDayEnd = end + MINUTES_PER_DAY;
  return end <= LATEST_NEXT_DAY_END && nextDayEnd - start <= LONGEST_OVERNIGHT_EVENT
    ? nextDayEnd
    : null;
}

interface EventTimePair {
  startTime?: string | null;
  endTime?: string | null;
}

/**
 * The times an event proposal means. A proposal with its own start supplies both fields, so a
 * blank end stays blank (#14845); otherwise both come from the guest's request.
 */
export function resolveEventTimePair(
  proposal: EventTimePair,
  request: EventTimePair
): { startTime: string | null; endTime: string | null } {
  const { startTime, endTime } = proposal.startTime != null ? proposal : request;
  return { startTime: startTime ?? null, endTime: endTime ?? null };
}

/**
 * Validates an optional `[startTime, endTime]` pair: `endTime` requires `startTime` and must be
 * later that day or early the next morning.
 */
export function validateEventTimeWindow(
  data: { startTime?: string; endTime?: string },
  ctx: z.RefinementCtx
): void {
  if (data.endTime !== undefined && data.startTime === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["startTime"],
      message: "Start time is required when end time is provided",
    });
    return;
  }
  if (
    data.startTime !== undefined &&
    data.endTime !== undefined &&
    eventEndMinute(data.startTime, data.endTime) === null
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["endTime"],
      message: "End time must be after start time",
    });
  }
}

/** Budget bands a guest can pick on the event request form; labels live in the widget catalogs. */
export const EVENT_REQUEST_BUDGET_BANDS = [
  "under_1k",
  "1k_to_2_5k",
  "2_5k_to_5k",
  "over_5k",
] as const;

export const EVENT_REQUEST_GUEST_NAME_MAX_LENGTH = 200;
export const EVENT_REQUEST_GUEST_EMAIL_MAX_LENGTH = 320;
export const EVENT_REQUEST_GUEST_PHONE_MAX_LENGTH = 40;
export const EVENT_REQUEST_OCCASION_MAX_LENGTH = 100;
export const EVENT_REQUEST_NOTES_MAX_LENGTH = 2000;

/**
 * Body of the public "request an event" form, for a party larger than the venue
 * maximum (The Big Table, #11562). The venue comes from the URL slug, never the body.
 */
export const EventRequestBodySchema = z
  .object({
    guestName: z.string().max(EVENT_REQUEST_GUEST_NAME_MAX_LENGTH).regex(/\S/),
    guestEmail: z.email().max(EVENT_REQUEST_GUEST_EMAIL_MAX_LENGTH),
    guestPhone: z
      .string()
      .trim()
      .min(1)
      .max(EVENT_REQUEST_GUEST_PHONE_MAX_LENGTH)
      .refine(isValidGuestPhone, "Invalid phone number")
      .optional(),
    partySize: z.number().int().min(1).max(10_000),
    requestedDate: z.iso.date(),
    startTime: EventTimeSchema.optional(),
    endTime: EventTimeSchema.optional(),
    occasion: z.string().max(EVENT_REQUEST_OCCASION_MAX_LENGTH).optional(),
    budgetBand: z.enum(EVENT_REQUEST_BUDGET_BANDS).optional(),
    notes: z.string().max(EVENT_REQUEST_NOTES_MAX_LENGTH).optional(),
    /** The booking widget's locale tag; stored as the language of the guest's later notices. Unsupported tags read as en-US. */
    locale: z.string().max(35).optional(),
  })
  .superRefine(validateEventTimeWindow);

export const EventRequestResultSchema = z.object({
  id: z.string(),
  status: z.literal("NEW"),
});

export const EVENT_REQUEST_STATUSES = [
  "NEW",
  "PROPOSED",
  /** The guest asked for changes to the proposal: staff revise it and send it again. */
  "CHANGES_REQUESTED",
  "ACCEPTED",
  "DECLINED",
  "EXPIRED",
] as const;

/** An event request as the owner inbox reads it (`GET /api/v1/event-requests`). */
export const EventRequestSummarySchema = z.object({
  id: z.string(),
  guestName: z.string(),
  guestEmail: z.string(),
  guestPhone: z.string().nullable(),
  partySize: z.number().int(),
  /** Calendar date, `YYYY-MM-DD`. */
  requestedDate: z.string(),
  /** Venue-local start time, `HH:MM`, when given. */
  startTime: z.string().nullable().optional(),
  /** Venue-local end time, `HH:MM`, when given. */
  endTime: z.string().nullable().optional(),
  occasion: z.string().nullable(),
  budgetBand: z.string().nullable(),
  notes: z.string().nullable(),
  status: z.enum(EVENT_REQUEST_STATUSES),
  createdAt: z.string(),
});

export const EventRequestListSchema = z.object({
  data: z.array(EventRequestSummarySchema),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  }),
});

export const EventRequestNewCountSchema = z.object({ count: z.number().int() });

/** Venue-wide Big Table pipeline revenue rollup (`NEW` / `PROPOSED` / `ACCEPTED`) in integer cents. A request awaiting changes counts as proposed. */
export const EventPipelineSummarySchema = z.object({
  newCount: z.number().int().min(0),
  newRevenueCents: z.number().int().min(0),
  proposedCount: z.number().int().min(0),
  proposedRevenueCents: z.number().int().min(0),
  acceptedCount: z.number().int().min(0),
  acceptedRevenueCents: z.number().int().min(0),
  totalRevenueCents: z.number().int().min(0),
});

export type EventRequestStatus = (typeof EVENT_REQUEST_STATUSES)[number];
export type EventRequestSummary = z.infer<typeof EventRequestSummarySchema>;
export type EventRequestList = z.infer<typeof EventRequestListSchema>;
export type EventRequestBody = z.infer<typeof EventRequestBodySchema>;
export type EventRequestResult = z.infer<typeof EventRequestResultSchema>;
export type EventPipelineSummary = z.infer<typeof EventPipelineSummarySchema>;
