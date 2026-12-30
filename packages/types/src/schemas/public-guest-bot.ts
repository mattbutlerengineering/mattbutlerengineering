import { z } from "zod";

/** External public edge route path (proxied & rate-limited by the edge worker, #12949). */
export const PUBLIC_GUEST_BOT_PATH = "/public/venues/:slug/bot" as const;

/** Internal `services/agent` path under DO ingress prefix (ADR-011, #12949). */
type GenIngressPrefix = `/${"api"}/${"gen"}`;
const GEN_INGRESS_PREFIX = ["", "api", "gen"].join("/") as GenIngressPrefix;
export const PUBLIC_GUEST_BOT_INTERNAL_PATH =
  `${GEN_INGRESS_PREFIX}${PUBLIC_GUEST_BOT_PATH}` as const;

/** Default daily spend cap per venue for unauthenticated guest concierge traffic (#12949). */
export const PUBLIC_GUEST_BOT_DAILY_CAP_USD = 0.15;

/** Mandatory safety disclaimer included whenever dietary or allergen topics appear. */
export const PUBLIC_GUEST_BOT_ALLERGEN_DISCLAIMER =
  "Please confirm any severe allergies or dietary requirements with your server.";

const ALLERGEN_DISCLAIMERS: ReadonlyMap<string, string> = new Map([
  ["es", "Confirma cualquier alergia grave o restricción alimentaria con tu mesero."],
  [
    "fr",
    "Veuillez confirmer toute allergie grave ou restriction alimentaire auprès de votre serveur.",
  ],
]);

/** The allergen disclaimer in the language of `locale`; English when it has no translation. */
export function publicGuestBotAllergenDisclaimer(locale?: string): string {
  const language = locale?.split("-")[0]?.toLowerCase() ?? "";
  return ALLERGEN_DISCLAIMERS.get(language) ?? PUBLIC_GUEST_BOT_ALLERGEN_DISCLAIMER;
}

/** The longest assistant turn a request may carry; a client cuts a longer reply to fit. */
export const PUBLIC_GUEST_BOT_MAX_ASSISTANT_CHARS = 1000;

export const PublicGuestBotParamsSchema = z.object({
  slug: z.string().min(1).max(100),
});

export const PublicGuestBotMessageSchema = z.discriminatedUnion("role", [
  z.object({
    role: z.literal("user"),
    content: z.string().trim().min(1).max(500),
  }),
  z.object({
    role: z.literal("assistant"),
    content: z.string().trim().min(1).max(PUBLIC_GUEST_BOT_MAX_ASSISTANT_CHARS),
  }),
]);

export const PublicGuestBotRequestSchema = z.object({
  messages: z.array(PublicGuestBotMessageSchema).min(1).max(8),
  locale: z.string().max(16).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
    .optional(),
  // Context for the answer, not a booking: the widget allows parties larger than
  // the 20 an availability lookup takes, and they must still be able to ask.
  partySize: z.number().int().min(1).max(10_000).optional(),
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
