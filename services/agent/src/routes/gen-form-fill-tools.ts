import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";

/**
 * The tools of the form-fill route (chat-fills-forms). `propose_form_patch`
 * performs no server write and no network call: it shape-checks the model's
 * proposal and returns it, so it streams to the client, which re-validates it
 * through the form's own rules before anything lands (the chat never saves).
 *
 * Fields mirror the architecture data model. Values are strings because the
 * forms hold strings; the client adapter parses them.
 */

const numeral = (max: number) =>
  z
    .string()
    .regex(/^\d+$/, "must be a whole number")
    .refine((v) => Number(v) > 0 && Number(v) <= max, `must be between 1 and ${max}`);

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const clock = z.string().regex(CLOCK, "must be a 24-hour time like 19:00");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date like 2026-12-04");
const text = (max: number) => z.string().max(max);

const OCCASIONS = ["birthday", "anniversary", "business", "date_night", "other", "none"] as const;
const SEATINGS = ["booth", "patio", "bar", "window", "quiet", "no_preference"] as const;
const occasion = z.enum(OCCASIONS, { error: "must be one of the offered occasions" });
const seating = z.enum(SEATINGS, { error: "must be one of the offered seating preferences" });

/** form -> the fields the model may set on it. The single extension point. */
const FORM_FIELDS = {
  newReservation: {
    guestId: text(64),
    guestName: text(120),
    guestEmail: text(200),
    guestPhone: text(40),
    partySize: numeral(8),
    date: day,
    startTime: clock,
    tableId: text(64),
    occasion,
    seatingPreference: seating,
  },
  walkIn: {
    guestId: text(64),
    guestName: text(120),
    partySize: numeral(8),
    tableId: text(64),
    occasion,
    seatingPreference: seating,
  },
  editReservation: {
    startTime: clock,
    endTime: clock,
    partySize: numeral(500),
    tableId: text(64),
    notes: text(500),
    occasion,
    seatingPreference: seating,
  },
  guest: {
    name: text(120),
    email: text(200),
    phone: text(40),
    notes: text(500),
    tags: text(200),
    dietaryRestrictions: text(200),
  },
} as const;

export type FormName = keyof typeof FORM_FIELDS;

export const FORM_NAMES = Object.keys(FORM_FIELDS) as [FormName, ...FormName[]];

/** The field names the model may set (and see in the draft) for a form. */
export function formFillFields(form: FormName): string[] {
  return Object.keys(FORM_FIELDS[form]);
}

const FORM_SCHEMAS: Record<FormName, z.ZodType<Record<string, string>>> = Object.fromEntries(
  FORM_NAMES.map((form) => [form, z.object(FORM_FIELDS[form]).partial().strict()])
) as unknown as Record<FormName, z.ZodType<Record<string, string>>>;

export type FormPatch = { form: FormName; data: Record<string, string> };

export type FormPatchProposal = { ok: true; patch: FormPatch } | { ok: false; error: string };

export function proposeFormPatch(input: unknown): FormPatchProposal {
  const { form, data } = (input ?? {}) as { form?: unknown; data?: unknown };
  if (typeof form !== "string" || !(form in FORM_SCHEMAS)) {
    return { ok: false, error: "Unknown form." };
  }
  const parsed = FORM_SCHEMAS[form as FormName].safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join("; ") };
  }
  if (Object.keys(parsed.data).length === 0) {
    return { ok: false, error: "The patch sets no fields." };
  }
  return { ok: true, patch: { form: form as FormName, data: parsed.data } };
}

export const PROPOSE_FORM_PATCH_TOOL = "propose_form_patch";

export function createFormFillTools(): ToolSet {
  return {
    [PROPOSE_FORM_PATCH_TOOL]: tool({
      description:
        "Fill fields on the current form with values the staff member stated. Call at most once per turn, only with values they gave. Never guess.",
      inputSchema: z.object({
        form: z.enum(FORM_NAMES),
        data: z
          .record(z.string(), z.string())
          .describe(
            "Field name to value, all strings. newReservation: guestId, guestName, guestEmail, guestPhone, partySize (1-8), date (YYYY-MM-DD), startTime (24-hour HH:mm), tableId, occasion, seatingPreference. walkIn: guestId, guestName, partySize (1-8), tableId, occasion, seatingPreference. editReservation: startTime, endTime (HH:mm), partySize, tableId, notes, occasion, seatingPreference. guest: name, email, phone, notes, tags and dietaryRestrictions (comma lists). occasion: birthday, anniversary, business, date_night, other, none. seatingPreference: booth, patio, bar, window, quiet, no_preference."
          ),
      }),
      execute: async (input) => proposeFormPatch(input),
    }),
  };
}
