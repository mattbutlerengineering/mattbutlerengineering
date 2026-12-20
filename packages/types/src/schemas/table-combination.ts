import { z } from "zod";

export const TableCombinationSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  name: z.string().min(1),
  tableIds: z.array(z.string()),
  minSeats: z.number().int().min(1),
  maxSeats: z.number().int().min(1),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const CreateTableCombinationRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    tableIds: z.array(z.string().min(1)).min(2),
    minSeats: z.number().int().min(1),
    maxSeats: z.number().int().min(1),
    isActive: z.boolean().optional(),
  })
  .refine((d) => new Set(d.tableIds).size >= 2, {
    message: "At least two distinct tables are required",
    path: ["tableIds"],
  })
  .refine((d) => d.minSeats <= d.maxSeats, {
    message: "minSeats must be less than or equal to maxSeats",
    path: ["maxSeats"],
  });

export const UpdateTableCombinationRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    tableIds: z.array(z.string().min(1)).min(2).optional(),
    minSeats: z.number().int().min(1).optional(),
    maxSeats: z.number().int().min(1).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((d) => d.tableIds === undefined || new Set(d.tableIds).size >= 2, {
    message: "At least two distinct tables are required",
    path: ["tableIds"],
  })
  .refine((d) => d.minSeats === undefined || d.maxSeats === undefined || d.minSeats <= d.maxSeats, {
    message: "minSeats must be less than or equal to maxSeats",
    path: ["maxSeats"],
  });

export const TableCombinationVenueQuerySchema = z.object({
  venueId: z.string().min(1),
});

export type TableCombination = z.infer<typeof TableCombinationSchema>;
export type CreateTableCombinationRequest = z.infer<typeof CreateTableCombinationRequestSchema>;
export type UpdateTableCombinationRequest = z.infer<typeof UpdateTableCombinationRequestSchema>;
