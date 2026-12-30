import { useMemo } from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { parseISODate } from "./dateMath";

export interface TapeChartFormatters {
  /** "Fri" */
  dayWeekdayShort: (iso: string) => string;
  /** "28" */
  dayNumeric: (iso: string) => string;
  /** "Friday, October 28, 2022" — used for aria-labels. */
  dayLong: (iso: string) => string;
  /** "October 2022" — month divider in day header. */
  monthYearLong: (iso: string) => string;
  /** Currency-formatted rate, e.g. "$1,290.00". Pass minor units. */
  currency: (minorUnits: number, currencyCode?: string) => string;
  /** Plain number. */
  number: (n: number) => string;
  /** Locale-correct plural category. */
  pluralCategory: (n: number) => Intl.LDMLPluralRule;
  /** Collator for sorting room names. */
  compare: (a: string, b: string) => number;
  /** Today's ISO date in the chart's time zone. */
  todayISO: () => string;
  locale: string;
  timeZone?: string;
}

export function useTapeChartI18n(
  locale?: string,
  timeZone?: string,
  defaultCurrency?: string
): TapeChartFormatters {
  const { locale: providerLocale } = useRialtoLocale();
  // ADR-028 order: explicit prop, provider, navigator, en-US.
  const effectiveLocale =
    locale ?? providerLocale ?? (typeof navigator !== "undefined" ? navigator.language : "en-US");

  return useMemo(() => {
    // A YYYY-MM-DD value is a calendar day, parsed at UTC midnight. Formatting
    // that instant in any other zone (the runtime zone, or an explicit
    // America/Los_Angeles) lands on the previous evening, so headers and bar
    // labels read one day earlier than the date string. Labels always use UTC.
    // `timeZone` still chooses which calendar day is "today".
    const civilTimeZone = "UTC";
    const weekdayShort = new Intl.DateTimeFormat(effectiveLocale, {
      weekday: "short",
      timeZone: civilTimeZone,
    });
    const dayNumeric = new Intl.DateTimeFormat(effectiveLocale, {
      day: "2-digit",
      timeZone: civilTimeZone,
    });
    const dayLong = new Intl.DateTimeFormat(effectiveLocale, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: civilTimeZone,
    });
    const monthYearLong = new Intl.DateTimeFormat(effectiveLocale, {
      month: "long",
      year: "numeric",
      timeZone: civilTimeZone,
    });
    const todayParts = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone,
    });
    const numberFmt = new Intl.NumberFormat(effectiveLocale);
    const plural = new Intl.PluralRules(effectiveLocale);
    const collator = new Intl.Collator(effectiveLocale, { numeric: true, sensitivity: "base" });

    const currencyCache = new Map<string, Intl.NumberFormat>();
    const getCurrency = (code: string) => {
      let fmt = currencyCache.get(code);
      if (!fmt) {
        fmt = new Intl.NumberFormat(effectiveLocale, { style: "currency", currency: code });
        currencyCache.set(code, fmt);
      }
      return fmt;
    };

    return {
      dayWeekdayShort: (iso) => weekdayShort.format(parseISODate(iso)),
      dayNumeric: (iso) => dayNumeric.format(parseISODate(iso)),
      dayLong: (iso) => dayLong.format(parseISODate(iso)),
      monthYearLong: (iso) => monthYearLong.format(parseISODate(iso)),
      currency: (minorUnits, code) => {
        const c = code ?? defaultCurrency ?? "USD";
        const fmt = getCurrency(c);
        // Minor units differ by currency: none for JPY, three digits for KWD.
        return fmt.format(minorUnits / 10 ** (fmt.resolvedOptions().maximumFractionDigits ?? 2));
      },
      number: (n) => numberFmt.format(n),
      pluralCategory: (n) => plural.select(n),
      compare: (a, b) => collator.compare(a, b),
      todayISO: () => {
        // en-CA yields YYYY-MM-DD reliably; we then parse parts to be explicit.
        const parts = todayParts.formatToParts(new Date());
        const y = parts.find((p) => p.type === "year")?.value ?? "1970";
        const m = parts.find((p) => p.type === "month")?.value ?? "01";
        const d = parts.find((p) => p.type === "day")?.value ?? "01";
        return `${y}-${m}-${d}`;
      },
      locale: effectiveLocale,
      timeZone,
    };
  }, [effectiveLocale, timeZone, defaultCurrency]);
}
