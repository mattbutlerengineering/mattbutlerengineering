import type { ReactElement } from "react";
import type { StickerId } from "../registry.js";
import {
  ActivitySticker,
  BriefingSticker,
  ChatSticker,
  DashboardSticker,
  EventsSticker,
  HostSticker,
  MenusSticker,
  NightSticker,
  ProfileSticker,
  SettingsSticker,
  TerminologySticker,
  TimelineSticker,
  UsersSticker,
} from "./concepts.js";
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

/** The one drawing of each resource and concept. A missing one fails `tsc`. */
export const STICKERS: Readonly<Record<StickerId, () => ReactElement>> = {
  venueGroup: VenueGroupSticker,
  venue: VenueSticker,
  floorPlan: FloorPlanSticker,
  section: SectionSticker,
  table: TableSticker,
  partySize: PartySizeSticker,
  regularHours: RegularHoursSticker,
  seasonalHours: SeasonalHoursSticker,
  specialHours: SpecialHoursSticker,
  dateException: SpecialDateSticker,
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
  dashboard: DashboardSticker,
  briefing: BriefingSticker,
  timeline: TimelineSticker,
  host: HostSticker,
  night: NightSticker,
  menus: MenusSticker,
  events: EventsSticker,
  chat: ChatSticker,
  profile: ProfileSticker,
  settings: SettingsSticker,
  terminology: TerminologySticker,
  users: UsersSticker,
  activity: ActivitySticker,
};
