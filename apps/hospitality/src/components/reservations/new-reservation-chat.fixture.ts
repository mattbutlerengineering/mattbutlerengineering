/**
 * Ten phrasings for the new-reservation chat, with the patch a correct model proposes for each.
 * They run against this context: "now" is Thursday 2026-12-03 and the venue is open every quarter hour
 * from 11:00 to 22:45. `expected` leaves out every field the phrasing does not state. The live-model
 * run that scores them (8 of 10 must match, PRD success criterion 2) is not part of the unit suite.
 */

/** The service day the form shows when the chat is opened. */
export const FIXTURE_TODAY = "2026-12-03";

/** The two guests the guest-lookup fixtures and the demo seed. */
export const GARCIA_GUESTS = [
  { id: "g-ana", name: "Ana Garcia", visitCount: 12 },
  { id: "g-luis", name: "Luis Garcia", visitCount: 3 },
] as const;

export interface NewReservationFixture {
  readonly phrasing: string;
  readonly expected: Readonly<Record<string, string>>;
  /** The phrasing names two guests: a correct reply asks which one and fills no guest field. */
  readonly asksWhichGuest?: true;
}

export const NEW_RESERVATION_FIXTURES: readonly NewReservationFixture[] = [
  {
    phrasing: "6 for the Garcias Friday at 7, window",
    expected: {
      partySize: "6",
      date: "2026-12-04",
      startTime: "19:00",
      seatingPreference: "window",
    },
    asksWhichGuest: true,
  },
  {
    phrasing: "Table for 2 tomorrow at 8",
    expected: { partySize: "2", date: "2026-12-04", startTime: "20:00" },
  },
  {
    phrasing: "Party of 4 tonight at 7:30",
    expected: { partySize: "4", date: "2026-12-03", startTime: "19:30" },
  },
  {
    phrasing: "Birthday dinner for 8 on Saturday at 6",
    expected: { partySize: "8", date: "2026-12-05", startTime: "18:00", occasion: "birthday" },
  },
  {
    phrasing: "Anniversary, two of us, booth, 8 pm tonight",
    expected: {
      partySize: "2",
      date: "2026-12-03",
      startTime: "20:00",
      occasion: "anniversary",
      seatingPreference: "booth",
    },
  },
  {
    phrasing: "Business lunch for 5 Monday at noon",
    expected: { partySize: "5", date: "2026-12-07", startTime: "12:00", occasion: "business" },
  },
  {
    phrasing: "Put Luis Garcia down for 3 at 9 tomorrow",
    expected: { guestId: "g-luis", partySize: "3", date: "2026-12-04", startTime: "21:00" },
  },
  {
    phrasing: "Patio for 4 Sunday at 5:30",
    expected: {
      partySize: "4",
      date: "2026-12-06",
      startTime: "17:30",
      seatingPreference: "patio",
    },
  },
  {
    phrasing: "Under Smith, smith@example.com, 6:45 pm tonight, party of 2",
    expected: {
      guestName: "Smith",
      guestEmail: "smith@example.com",
      partySize: "2",
      date: "2026-12-03",
      startTime: "18:45",
    },
  },
  {
    phrasing: "Quiet table for 6, date night, Friday 7:15",
    expected: {
      partySize: "6",
      date: "2026-12-04",
      startTime: "19:15",
      seatingPreference: "quiet",
      occasion: "date_night",
    },
  },
];

/** PRD success criterion 2: at least 8 of the 10 phrasings must produce their expected values. */
export const FIXTURE_PASS_THRESHOLD = 8;

/** Counts the phrasings whose proposed patch equals the expected one, field for field. */
export function scoreFixtureRun(proposed: ReadonlyArray<Readonly<Record<string, string>> | null>): {
  matched: number;
  total: number;
  pass: boolean;
} {
  const matched = NEW_RESERVATION_FIXTURES.filter((fixture, i) => {
    const got = proposed[i];
    const want = fixture.expected;
    return (
      got !== null &&
      got !== undefined &&
      Object.keys(want).length === Object.keys(got).length &&
      Object.entries(want).every(([field, value]) => got[field] === value)
    );
  }).length;
  return {
    matched,
    total: NEW_RESERVATION_FIXTURES.length,
    pass: matched >= FIXTURE_PASS_THRESHOLD,
  };
}
