import type { TFunction } from "i18next";
import type { Reservation } from "@mbe/types";

const OCCASIONS = ["birthday", "anniversary", "business", "date_night", "other"] as const;
const SEATINGS = ["booth", "patio", "bar", "window", "quiet"] as const;

/** The occasion in words; `null` when the booking names none. */
export function occasionText(t: TFunction, value: string | null | undefined): string | null {
  if (!value || value === "none") return null;
  const known = OCCASIONS.find((o) => o === value);
  return known ? t(`reservations.occasion.${known}`) : value.replace(/_/g, " ");
}

/** The seating request in words; `null` when the booking has none. */
export function seatingText(t: TFunction, value: string | null | undefined): string | null {
  if (!value || value === "no_preference") return null;
  const known = SEATINGS.find((o) => o === value);
  return known ? t(`reservations.seating.${known}`) : value.replace(/_/g, " ");
}

/** Whether the booking names an occasion or a seating request. */
export function hasBookingWishes({
  occasion,
  seatingPreference,
}: Pick<Reservation, "occasion" | "seatingPreference">): boolean {
  return (
    (!!occasion && occasion !== "none") ||
    (!!seatingPreference && seatingPreference !== "no_preference")
  );
}
