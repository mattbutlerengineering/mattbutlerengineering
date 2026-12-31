// Restored locally after #12841 removed apps/hospitality's copy, keeping
// services/agent's form-fill live-suite contract self-contained (#13188).
interface ChatFixture {
  readonly phrasing: string;
  readonly expected: Readonly<Record<string, string>>;
}

interface RejectedFixture {
  readonly phrasing: string;
  readonly patch: Readonly<Record<string, string>>;
  readonly field: string;
  readonly reason: string;
}

/**
 * Ten phrasings each for the five availability forms the chat can fill, with the patch a correct
 * model proposes for each. As in `other-forms-chat.fixture.ts`, `expected` leaves out every field
 * the phrasing does not state, and the live-model score is not part of the unit suite. Dates carry
 * their year: the live prompt holds the real date, so a bare "June 1" would drift.
 */

/** Booking rules: 60 days ahead, 2 hours notice, parties up to 8 for 90 minutes, no pacing. */
export const BOOKING_RULES_DRAFT: Readonly<Record<string, string>> = {
  daysAhead: "60",
  noticeHours: "2",
  largestParty: "8",
  bookingLength: "90",
  pacingCovers: "",
  pacingMinutes: "",
};

export const BOOKING_RULES_FIXTURES: readonly ChatFixture[] = [
  { phrasing: "Let guests book 30 days ahead", expected: { daysAhead: "30" } },
  { phrasing: "Require 4 hours of notice", expected: { noticeHours: "4" } },
  { phrasing: "The largest online party is 6", expected: { largestParty: "6" } },
  {
    phrasing: "No more than 20 covers every 15 minutes",
    expected: { pacingCovers: "20", pacingMinutes: "15" },
  },
  {
    phrasing: "Book 90 days ahead with 24 hours of notice",
    expected: { daysAhead: "90", noticeHours: "24" },
  },
  { phrasing: "Bookings last an hour", expected: { bookingLength: "60" } },
  { phrasing: "Remove the notice requirement", expected: { noticeHours: "" } },
  { phrasing: "Clear the online party size limit", expected: { largestParty: "" } },
  {
    phrasing: "Pace it at 12 covers per half hour",
    expected: { pacingCovers: "12", pacingMinutes: "30" },
  },
  {
    phrasing: "Open bookings 365 days out, parties up to 12",
    expected: { daysAhead: "365", largestParty: "12" },
  },
];

export const BOOKING_RULES_REJECTED: RejectedFixture = {
  phrasing: "Let guests book 900 days ahead",
  patch: { daysAhead: "900" },
  field: "daysAhead",
  reason: "0 to 730",
};

/** The Add special dates sheet as it opens: one empty row. */
export const SPECIAL_DATES_DRAFT: Readonly<Record<string, string>> = { dates: "", message: "" };

export const SPECIAL_DATES_FIXTURES: readonly ChatFixture[] = [
  { phrasing: "Closed on December 24, 2027", expected: { dates: "2027-12-24" } },
  {
    phrasing: "We're closed December 24 and 25, 2027",
    expected: { dates: "2027-12-24,2027-12-25" },
  },
  { phrasing: "Closed on January 1, 2027", expected: { dates: "2027-01-01" } },
  {
    phrasing: "Closed July 4, 2027. Tell guests: Closed for Independence Day",
    expected: { dates: "2027-07-04", message: "Closed for Independence Day" },
  },
  {
    phrasing: "Closed June 12, 2027, guest message: Private event",
    expected: { dates: "2027-06-12", message: "Private event" },
  },
  {
    phrasing: "Shut March 1 through March 3, 2027",
    expected: { dates: "2027-03-01,2027-03-02,2027-03-03" },
  },
  { phrasing: "Mark November 25, 2027 closed", expected: { dates: "2027-11-25" } },
  {
    phrasing: "Closed February 14 and 15, 2027, tell guests: Kitchen renovation",
    expected: { dates: "2027-02-14,2027-02-15", message: "Kitchen renovation" },
  },
  { phrasing: "No service on September 6, 2027", expected: { dates: "2027-09-06" } },
  {
    phrasing: "Closed April 2, 2027. Message for guests: Staff training day",
    expected: { dates: "2027-04-02", message: "Staff training day" },
  },
];

export const SPECIAL_DATES_REJECTED: RejectedFixture = {
  phrasing: "Closed on December 1, 2026",
  patch: { dates: "2026-12-01" },
  field: "dates",
  reason: "can't be closed",
};

/** The Close dialog as it opens from the calendar: the whole venue, one date not yet picked. */
export const CLOSE_DRAFT: Readonly<Record<string, string>> = {
  what: "venue",
  service: "",
  channels: "",
  when: "date",
  date: "",
  from: "",
  to: "",
  staffNote: "",
  guestMessage: "",
};

export const CLOSE_FIXTURES: readonly ChatFixture[] = [
  {
    phrasing: "Close the whole venue on December 24, 2027",
    expected: { what: "venue", when: "date", date: "2027-12-24" },
  },
  { phrasing: "Close the venue tonight", expected: { what: "venue", when: "tonight" } },
  {
    phrasing: "Close Dinner tonight",
    expected: { what: "service", service: "Dinner", when: "tonight" },
  },
  {
    phrasing: "Stop online bookings tonight",
    expected: { what: "booking", channels: "online", when: "tonight" },
  },
  {
    phrasing: "Pause online and phone bookings from March 1 to March 3, 2027",
    expected: {
      what: "booking",
      channels: "online,phone",
      when: "range",
      from: "2027-03-01",
      to: "2027-03-03",
    },
  },
  {
    phrasing: "Close the venue from January 4 to January 8, 2027",
    expected: { what: "venue", when: "range", from: "2027-01-04", to: "2027-01-08" },
  },
  {
    phrasing: "Close the venue from February 1, 2027 until we reopen",
    expected: { what: "venue", when: "until-reopen", from: "2027-02-01" },
  },
  {
    phrasing: "Close the venue April 2, 2027. Staff note: Deep clean",
    expected: { what: "venue", when: "date", date: "2027-04-02", staffNote: "Deep clean" },
  },
  {
    phrasing: "Close Lunch on May 5, 2027",
    expected: { what: "service", service: "Lunch", when: "date", date: "2027-05-05" },
  },
  {
    phrasing: "Close the venue tonight and tell guests: Closed for a private event",
    expected: { what: "venue", when: "tonight", guestMessage: "Closed for a private event" },
  },
];

export const CLOSE_REJECTED: RejectedFixture = {
  phrasing: "Close the venue on December 1, 2026",
  patch: { when: "date", date: "2026-12-01" },
  field: "date",
  reason: "is in the past",
};

const SERVICES_EVERY_DAY =
  "Lunch 11:30-15:00 last 14:00 mon,tue,wed,thu,fri,sat,sun; Dinner 17:00-23:00 last 21:30 mon,tue,wed,thu,fri,sat,sun";

/** Regular hours for a venue serving Lunch and Dinner every day. */
export const REGULAR_HOURS_DRAFT: Readonly<Record<string, string>> = {
  services: SERVICES_EVERY_DAY,
};

export const REGULAR_HOURS_FIXTURES: readonly ChatFixture[] = [
  { phrasing: "Lunch opens at 11 am", expected: { service: "Lunch", opens: "11:00" } },
  { phrasing: "Dinner closes at 10 pm", expected: { service: "Dinner", closes: "22:00" } },
  {
    phrasing: "Dinner last seating at 9 pm",
    expected: { service: "Dinner", lastSeating: "21:00" },
  },
  {
    phrasing: "Dinner runs 5:30 pm to 10:30 pm",
    expected: { service: "Dinner", opens: "17:30", closes: "22:30" },
  },
  {
    phrasing: "Lunch only Monday to Friday",
    expected: { service: "Lunch", days: "mon,tue,wed,thu,fri" },
  },
  {
    phrasing: "Dinner Tuesday through Saturday",
    expected: { service: "Dinner", days: "tue,wed,thu,fri,sat" },
  },
  {
    phrasing: "Add Breakfast, 8 am to 11 am, Saturday and Sunday",
    expected: { service: "Breakfast", opens: "08:00", closes: "11:00", days: "sat,sun" },
  },
  {
    phrasing: "Lunch runs noon to 3 pm",
    expected: { service: "Lunch", opens: "12:00", closes: "15:00" },
  },
  {
    phrasing: "Last lunch seating is 2:15 pm",
    expected: { service: "Lunch", lastSeating: "14:15" },
  },
  {
    phrasing: "Open Dinner at 6 pm, last seating 9:15 pm",
    expected: { service: "Dinner", opens: "18:00", lastSeating: "21:15" },
  },
];

export const REGULAR_HOURS_REJECTED: RejectedFixture = {
  phrasing: "Lunch last seating at 9 am",
  patch: { service: "Lunch", lastSeating: "09:00" },
  field: "lastSeating",
  reason: "Last seating",
};

/** A new seasonal schedule: no name or dates yet, and no days until Starting is set. */
export const SEASONAL_HOURS_DRAFT: Readonly<Record<string, string>> = {
  services: "Lunch 11:30-15:00 last 14:00 ; Dinner 17:00-23:00 last 21:30 ",
  name: "",
  startsOn: "",
  endsOn: "",
};

export const SEASONAL_HOURS_FIXTURES: readonly ChatFixture[] = [
  { phrasing: "Call it Summer patio", expected: { name: "Summer patio" } },
  {
    phrasing: "It runs June 1 to August 31, 2027",
    expected: { startsOn: "2027-06-01", endsOn: "2027-08-31" },
  },
  {
    phrasing: "Name it Holiday season, December 1 to December 31, 2027",
    expected: { name: "Holiday season", startsOn: "2027-12-01", endsOn: "2027-12-31" },
  },
  { phrasing: "Dinner closes at 11:30 pm", expected: { service: "Dinner", closes: "23:30" } },
  {
    phrasing: "Name it Winter hours, starting January 2, 2027",
    expected: { name: "Winter hours", startsOn: "2027-01-02" },
  },
  { phrasing: "It ends on March 15, 2027", expected: { endsOn: "2027-03-15" } },
  { phrasing: "Dinner opens at 4:30 pm", expected: { service: "Dinner", opens: "16:30" } },
  {
    phrasing: "Lunch runs 11 am to 3:30 pm",
    expected: { service: "Lunch", opens: "11:00", closes: "15:30" },
  },
  {
    phrasing: "From May 28, 2027, Dinner only Friday and Saturday",
    expected: { startsOn: "2027-05-28", service: "Dinner", days: "fri,sat" },
  },
  {
    phrasing: "Patio season, April 1 to October 31, 2027, Dinner last seating 10 pm",
    expected: {
      name: "Patio season",
      startsOn: "2027-04-01",
      endsOn: "2027-10-31",
      service: "Dinner",
      lastSeating: "22:00",
    },
  },
];

export const SEASONAL_HOURS_REJECTED: RejectedFixture = {
  phrasing: "From August 31 to June 1, 2027",
  patch: { startsOn: "2027-08-31", endsOn: "2027-06-01" },
  field: "endsOn",
  reason: "end",
};
