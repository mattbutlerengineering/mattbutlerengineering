/** The locales the static sites ship copy for. */
export type SiteLocale = "en-US" | "en-GB" | "es-MX" | "fr-CA";

const BY_LANGUAGE: Readonly<Record<string, SiteLocale>> = {
  en: "en-US",
  es: "es-MX",
  fr: "fr-CA",
};

/** The first supported locale in the visitor's preference order; en-US when none match. */
export function siteLocale(languages: readonly string[]): SiteLocale {
  const matches = languages.map((language) => {
    const tag = language.toLowerCase();
    return tag === "en-gb" ? "en-GB" : BY_LANGUAGE[tag.split("-")[0] ?? ""];
  });
  return matches.find((match) => match !== undefined) ?? "en-US";
}
