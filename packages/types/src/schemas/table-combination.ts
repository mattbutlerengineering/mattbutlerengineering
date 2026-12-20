import { z } from "zod";

/**
 * Joinable table groups (#10483, part 1 of 4: #12847). A combination is a named
 * set of tables a manager lets the venue book together for larger parties.
 * Single-table bookings are untouched (`Reservation.tableId` stays as is).
 */

const memberTableIds = z
  .array(z.string().min(1))
  .min(2, "A combination needs at least 2 tables")
  .refine((ids) => new Set(ids).size === ids.length, "Member tables must be distinct");

/** Default `maxCovers` when the manager omits it: the sum of member capacities. */
export function defaultCombinationMaxCovers(capacities: readonly number[]): number {
  return capacities.reduce((sum, capacity) => sum + capacity, 0);
}

export const TableCombinationSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  name: z.string(),
  minCovers: z.number().int().min(1),
  maxCovers: z.number().int().min(1),
  active: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const TableCombinationMemberSchema = z.object({
  combinationId: z.string(),
  tableId: z.string(),
  venueId: z.string(),
});

const maxAtLeastMin = (v: { minCovers?: number | undefined; maxCovers?: number | undefined }) =>
  v.minCovers === undefined || v.maxCovers === undefined || v.maxCovers >= v.minCovers;
const maxAtLeastMinMessage = { message: "maxCovers must be >= minCovers", path: ["maxCovers"] };

export const CreateTableCombinationSchema = z
  .object({
    name: z.string().trim().min(1),
    tableIds: memberTableIds,
    minCovers: z.number().int().min(1),
    /** Omitted → the server defaults it to the sum of member table capacities. */
    maxCovers: z.number().int().min(1).optional(),
  })
  .refine(maxAtLeastMin, maxAtLeastMinMessage);

export const UpdateTableCombinationSchema = z
  .object({
    name: z.string().trim().min(1).optional(),
    tableIds: memberTableIds.optional(),
    minCovers: z.number().int().min(1).optional(),
    maxCovers: z.number().int().min(1).optional(),
    /** Deactivating stops new bookings only; existing future bookings stay intact. */
    active: z.boolean().optional(),
  })
  .refine(maxAtLeastMin, maxAtLeastMinMessage);

export type TableCombination = z.infer<typeof TableCombinationSchema>;
export type TableCombinationMember = z.infer<typeof TableCombinationMemberSchema>;
export type CreateTableCombination = z.infer<typeof CreateTableCombinationSchema>;
export type UpdateTableCombination = z.infer<typeof UpdateTableCombinationSchema>;
