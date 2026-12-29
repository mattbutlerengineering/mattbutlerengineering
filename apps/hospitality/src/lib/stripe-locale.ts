import type { StripeElementLocale } from "@stripe/stripe-js";

/** The guest's language for Stripe, which has no es-MX and otherwise follows the browser. */
export function toStripeLocale(language: string): StripeElementLocale {
  if (language.startsWith("es")) return "es-419";
  if (language.startsWith("fr")) return "fr-CA";
  return language === "en-GB" ? "en-GB" : "en";
}
