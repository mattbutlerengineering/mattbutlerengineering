import type { TFunction } from "i18next";
import { z } from "zod";
import { hasGuestContact } from "@mbe/types";

/** The guest drawer's field rules, shared with the form chat adapter. */
export function createGuestFormSchema(t: TFunction) {
  return (
    z
      .object({
        name: z.string().trim().min(1, t("crm.drawer.nameRequired")),
        email: z.string().email(t("crm.drawer.invalidEmail")).or(z.literal("")),
        // Same pattern as AddGuestFormSchema (packages/types/src/schemas/guest-form.ts): at least
        // 7 digits, ignoring formatting characters, so punctuation-heavy input like "-------1"
        // isn't accepted as a phone number.
        phone: z
          .string()
          .regex(/^[+\d\s\-().]*$/, t("crm.drawer.invalidPhone"))
          .refine((value) => value.replace(/\D/g, "").length >= 7, t("crm.drawer.invalidPhone"))
          .or(z.literal("")),
        notes: z.string(),
      })
      // Same contact-required rule the API enforces on update (services/reservations/src/routes/guests.ts):
      // a guest drawer edit must not clear both email and phone, or no one could reach that guest.
      // No field path: this is a cross-field rule, and the drawer only renders useFormState's
      // unmapped (no-path) issues, as the top banner — see fieldErrors in use-form-state.ts.
      .refine(hasGuestContact, { message: t("crm.drawer.contactRequired") })
  );
}

export const DIETARY_RESTRICTION_OPTIONS = [
  "vegetarian",
  "vegan",
  "gluten-free",
  "dairy-free",
  "nut-free",
  "halal",
  "kosher",
  "shellfish-free",
] as const;
