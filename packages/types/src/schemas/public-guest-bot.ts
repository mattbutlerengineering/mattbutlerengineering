import { z } from "zod";

/** Canonical public route path served by `services/agent` (#12949). */
export const PUBLIC_GUEST_BOT_PATH = "/public/venues/:slug/bot";

/** Default daily spend cap per venue for unauthenticated guest concierge traffic (#12949). */
export const PUBLIC_GUEST_BOT_DAILY_CAP_USD = 0.15;

/** Mandatory safety disclaimer included whenever dietary or allergen topics appear. */
export const PUBLIC_GUEST_BOT_ALLERGEN_DISCLAIMER =
  "Please confirm any severe allergies or dietary requirements with your server.";

export const PublicGuestBotMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(500),
});

export const PublicGuestBotRequestSchema = z.object({
  messages: z.array(PublicGuestBotMessageSchema).min(1).max(8),
  locale: z.string().max(16).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
    .optional(),
  partySize: z.number().int().min(1).max(20).optional(),
});

export const PublicGuestBotSlotChipSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeSlot: z.string().min(1).max(64),
  partySize: z.number().int().min(1).max(20),
  sectionId: z.string().min(1).max(64).optional(),
  sectionName: z.string().min(1).max(100).optional(),
  tableId: z.string().min(1).max(64).optional(),
  label: z.string().min(1).max(120),
});

export const PublicGuestBotCitationSchema = z.object({
  kind: z.enum(["menu", "knowledge"]),
  title: z.string().min(1).max(120),
  category: z.string().max(40).optional(),
});

export const PublicGuestBotResponseSchema = z.object({
  reply: z.string(),
  slotChips: z.array(PublicGuestBotSlotChipSchema),
  citations: z.array(PublicGuestBotCitationSchema),
  allergenDisclaimer: z.string().nullable(),
});

export type PublicGuestBotMessage = z.infer<typeof PublicGuestBotMessageSchema>;
export type PublicGuestBotRequest = z.infer<typeof PublicGuestBotRequestSchema>;
export type PublicGuestBotSlotChip = z.infer<typeof PublicGuestBotSlotChipSchema>;
export type PublicGuestBotCitation = z.infer<typeof PublicGuestBotCitationSchema>;
export type PublicGuestBotResponse = z.infer<typeof PublicGuestBotResponseSchema>;
