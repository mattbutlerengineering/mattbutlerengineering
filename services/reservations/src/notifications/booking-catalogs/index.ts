import type { GuestNoticeLocale } from "@mbe/types";
import { enUS } from "./en-US.js";
import { esMX } from "./es-MX.js";
import { frCA } from "./fr-CA.js";
import type { BookingCatalog } from "./types.js";

export type { BookingEmailEvent } from "./types.js";

const CATALOGS: Readonly<Record<GuestNoticeLocale, BookingCatalog>> = {
  "en-US": enUS,
  "es-MX": esMX,
  "fr-CA": frCA,
};

/** The booking email copy for a guest's language. */
export function bookingCatalog(locale: GuestNoticeLocale): BookingCatalog {
  return CATALOGS[locale];
}
