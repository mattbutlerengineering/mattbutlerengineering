import type { ReactElement } from "react";
import type { ResourceId } from "../registry.js";
import { GuestSticker, ReservationSticker, WalkInSticker } from "./guest.js";
import { RegularHoursSticker, SeasonalHoursSticker, SpecialHoursSticker } from "./hours.js";
import { AvailabilitySticker, BookingWidgetSticker, ServiceSticker } from "./offering.js";
import { FloorPlanSticker, VenueGroupSticker, VenueSticker } from "./place.js";
import { DepositSticker, NoShowSticker, WaitlistSticker } from "./queue.js";
import { BookingRulesSticker, ClosureSticker, SpecialDateSticker } from "./rules.js";
import { PartySizeSticker, SectionSticker, TableSticker } from "./seating.js";

export { tone } from "./tones.js";

/** Every sticker is drawn on a square grid of this many units. */
export const STICKER_GRID = 48;

/** The one drawing of each resource. A missing resource fails `tsc`. */
export const STICKERS: Readonly<Record<ResourceId, () => ReactElement>> = {
  venueGroup: VenueGroupSticker,
  venue: VenueSticker,
  floorPlan: FloorPlanSticker,
  section: SectionSticker,
  table: TableSticker,
  partySize: PartySizeSticker,
  regularHours: RegularHoursSticker,
  seasonalHours: SeasonalHoursSticker,
  specialHours: SpecialHoursSticker,
  specialDate: SpecialDateSticker,
  closure: ClosureSticker,
  bookingRules: BookingRulesSticker,
  guest: GuestSticker,
  reservation: ReservationSticker,
  walkIn: WalkInSticker,
  waitlist: WaitlistSticker,
  deposit: DepositSticker,
  noShow: NoShowSticker,
  service: ServiceSticker,
  availability: AvailabilitySticker,
  bookingWidget: BookingWidgetSticker,
};
