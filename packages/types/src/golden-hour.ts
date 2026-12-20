import { z } from "zod";
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const size = z.number().int().min(1).max(100);
export const experiencesSchema = z
  .array(
    z.strictObject({
      id: z.string().min(1).max(64),
      name: z.string().trim().min(1).max(80),
      durationMinutes: z.number().int().min(15).max(240),
      minPartySize: size,
      maxPartySize: size,
      from: clock,
      until: clock,
      spend: z.number().nonnegative().max(100000),
    })
  )
  .max(8);
export type Experience = z.infer<typeof experiencesSchema>[number];
export interface Opening {
  experience: Experience;
  tableId: string;
  table: string;
  time: string;
  end: string;
  partySize: number;
  buffer: number;
}
export interface GoldenHourReport {
  openings: Opening[];
  commitments: { id: string; table: string; name: string; end: string; seated: boolean }[];
  history: {
    name: string;
    bookings: number;
    covers: number;
    revenue: number;
    completed: number;
    onTime: number;
    delayed: number;
    following: number;
  }[];
}

export const goldenHourQuerySchema = z.strictObject({
  date: z.string(),
  partySize: z.string().regex(/^[1-9]\d{0,2}$/),
  live: z.enum(["true", "false"]).optional(),
});
