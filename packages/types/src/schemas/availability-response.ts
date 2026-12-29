import { z } from "zod";
import { TimeWaitlistEligibleSlotSchema } from "./waitlist.js";

/**
 * Response shapes of the availability listing routes, computed by the
 * availability engine (docs/features/venue-availability/architecture.md §
 * Reservations HTTP). The pre-engine shape is unchanged; the engine adds a
 * per-date `closure` and a venue-level `bookingPaused`.
 */

export const AvailableTableSchema = z.object({
  id: z.string(),
  name: z.string(),
  capacity: z.number().int(),
  minCovers: z.number().int(),
  maxCovers: z.number().int().nullable(),
});

/** The venue service a slot belongs to ("Dinner"), by its stable id and current name. */
export const SlotServiceSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
});

export const SlotCombinationSchema = z.object({
  id: z.string(),
  name: z.string(),
  tableIds: z.array(z.string()),
  minSeats: z.number().int(),
  maxSeats: z.number().int(),
});

export const TimeSlotSchema = z.object({
  experience: z.object({ id: z.string(), name: z.string(), end: z.string() }).optional(),
  time: z.string(),
  available: z.boolean(),
  tables: z.array(AvailableTableSchema).optional(),
  /** Best matching joinable table combination when no single table fits (#10483). */
  combination: SlotCombinationSchema.optional(),
  /** Absent for venues still on legacy hours, whose service ids are not stable across reads. */
  service: SlotServiceSchema.optional(),
});

/** The date is closed; `message` is the Manager's message for guests, or a default. */
export const AvailabilityClosureSchema = z.object({
  message: z.string().min(1),
  /** Set when the venue wrote no message: `message` is our English default (#14787). */
  isDefault: z.boolean().optional(),
  /** The venue itself is closed all day; absent when only booking is off. */
  allDay: z.boolean().optional(),
});

/** Online booking is paused until the venue reopens it; `phone` only while phone booking is open. */
export const BookingPausedSchema = z.object({
  message: z.string().min(1),
  /** Set when the venue wrote no message: `message` is our English default (#14787). */
  isDefault: z.boolean().optional(),
  phone: z.string().optional(),
});

export const DateAvailabilitySchema = z.object({
  date: z.string(),
  hasAvailability: z.boolean(),
  slotCount: z.number().int().optional(),
  closure: AvailabilityClosureSchema.optional(),
});

/** One closed date in the public dates listing. */
export const PublicClosedDateSchema = z.object({
  date: z.string(),
  closure: AvailabilityClosureSchema,
});

/** `GET /public/v1/venues/:slug/availability/dates`: only the dates that are closed. */
export const PublicAvailabilityDatesResponseSchema = z.object({
  data: z.array(PublicClosedDateSchema),
});

/** One date's real hours, in minutes past its midnight (over 1440 past the next one); none when shut. */
export const PublicOpenHoursSchema = z.object({
  date: z.string(),
  windows: z.array(z.object({ from: z.number().int(), to: z.number().int() })),
});

/** `GET /public/v1/venues/:slug/availability/hours`. */
export const PublicOpenHoursResponseSchema = z.object({
  data: z.array(PublicOpenHoursSchema),
});

/** `GET /public/v1/venues/:slug/availability`. */
export const PublicAvailabilityResponseSchema = z.object({
  data: z.array(TimeSlotSchema),
  offers: z.array(TimeSlotSchema).optional(),
  closure: AvailabilityClosureSchema.optional(),
  bookingPaused: BookingPausedSchema.optional(),
  /** Full seating times eligible for the time-based waitlist (`no_table` or `pacing`, waitlist open; ADR-042). */
  waitlistTimes: z.array(TimeWaitlistEligibleSlotSchema).optional(),
  /** Staff paused that day's waitlist, so a walk-in cannot join it; absent while it is open. */
  waitlistPaused: z.boolean().optional(),
});

/**
 * One sister venue's public overflow availability (#13701).
 * Strictly public fields only: zero PII, zero internal table IDs.
 */
export const OverflowSiblingAvailabilitySchema = z.object({
  name: z.string(),
  slug: z.string(),
  ianaTimezone: z.string(),
  slots: z.array(z.string()),
});

/** `GET /public/v1/venues/:slug/overflow-availability`. */
export const PublicOverflowAvailabilityResponseSchema = z.object({
  siblings: z.array(OverflowSiblingAvailabilitySchema),
});

export type PublicOpenHours = z.infer<typeof PublicOpenHoursSchema>;
export type PublicClosedDate = z.infer<typeof PublicClosedDateSchema>;
export type PublicAvailabilityDatesResponse = z.infer<typeof PublicAvailabilityDatesResponseSchema>;
export type AvailabilityClosure = z.infer<typeof AvailabilityClosureSchema>;
export type BookingPaused = z.infer<typeof BookingPausedSchema>;
export type PublicAvailabilityResponse = z.infer<typeof PublicAvailabilityResponseSchema>;
export type OverflowSiblingAvailability = z.infer<typeof OverflowSiblingAvailabilitySchema>;
export type PublicOverflowAvailabilityResponse = z.infer<
  typeof PublicOverflowAvailabilityResponseSchema
>;
