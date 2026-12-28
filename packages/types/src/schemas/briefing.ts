import { z } from "zod";
import { CommunicationPreferenceSchema, StaffNoteSchema } from "./guest.js";
import { TableSchema } from "./floor-plan.js";
import { ReservationSchema } from "./reservation.js";

/** The only two statuses `briefingService.getBriefing`'s query (`status: { in: [...] }`) ever returns. */
export const BriefingStatusSchema = z.enum(["PENDING", "CONFIRMED"]);
export type BriefingStatus = z.infer<typeof BriefingStatusSchema>;

/** The guest CRM card the service briefing attaches (`services/briefing.ts`). */
export const BriefingGuestSchema = z.object({
  id: z.string(),
  name: z.string(),
  visitCount: z.number(),
  lastVisit: z.string().nullable(),
  dietaryRestrictions: z.array(z.string()).nullable(),
  notes: z.string().nullable(),
  staffNotes: z.array(StaffNoteSchema),
  tags: z.array(z.string()).nullable(),
  communicationPreference: CommunicationPreferenceSchema.nullable(),
});

/**
 * One reservation of tonight's briefing: the keys `briefingService.getBriefing`
 * maps, with the table and the guest card. `guestEmail` and `guestPhone` are
 * left out on purpose (PII), so a service row that carried them still cannot
 * put them on the wire.
 */
export const BriefingEntrySchema = ReservationSchema.pick({
  id: true,
  date: true,
  startTime: true,
  endTime: true,
  partySize: true,
  status: true,
  notes: true,
  cancellationReason: true,
  cancellationNote: true,
  guestName: true,
  guestId: true,
  userId: true,
  occasion: true,
  seatingPreference: true,
  tableId: true,
  venueId: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  status: BriefingStatusSchema,
  table: TableSchema.optional(),
  /** Every table of a party on joined tables; absent for a party on one table. */
  joinedTableNames: z.array(z.string()).optional(),
  guest: BriefingGuestSchema.nullable(),
});
