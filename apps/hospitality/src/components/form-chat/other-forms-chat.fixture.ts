import { FIXTURE_PASS_THRESHOLD } from "../reservations/new-reservation-chat.fixture.js";

/**
 * Ten phrasings each for the walk-in dialog, the edit-reservation drawer and the guest drawer,
 * with the patch a correct model proposes for each. `expected` leaves out every field the
 * phrasing does not state. The live-model run that scores them (8 of 10 must match, PRD success
 * criterion 2) is not part of the unit suite; the unit suite pins that each expected patch passes
 * its adapter.
 */

export interface ChatFixture {
  readonly phrasing: string;
  readonly expected: Readonly<Record<string, string>>;
}

/** A patch the form must refuse: which field carries the reason, and what the reason says. */
export interface RejectedFixture {
  readonly phrasing: string;
  readonly patch: Readonly<Record<string, string>>;
  readonly field: string;
  readonly reason: string;
}

/** The walk-in dialog as it opens: party of 2 on the smallest table. */
export const WALK_IN_DRAFT: Readonly<Record<string, string>> = {
  guestId: "",
  guestName: "",
  partySize: "2",
  tableId: "t2",
  occasion: "none",
  seatingPreference: "no_preference",
};

export const WALK_IN_FIXTURES: readonly ChatFixture[] = [
  { phrasing: "Party of 4, no name", expected: { partySize: "4" } },
  {
    phrasing: "Two for Kim, by the window",
    expected: { partySize: "2", guestName: "Kim", seatingPreference: "window" },
  },
  { phrasing: "Party of 3, it's a birthday", expected: { partySize: "3", occasion: "birthday" } },
  { phrasing: "Six of us, booth please", expected: { partySize: "6", seatingPreference: "booth" } },
  { phrasing: "Just one, at the bar", expected: { partySize: "1", seatingPreference: "bar" } },
  {
    phrasing: "Five under Okafor, anniversary",
    expected: { partySize: "5", guestName: "Okafor", occasion: "anniversary" },
  },
  {
    phrasing: "Eight of us at the big table",
    expected: { partySize: "8", tableId: "t8" },
  },
  {
    phrasing: "Business dinner for 4, somewhere quiet",
    expected: { partySize: "4", occasion: "business", seatingPreference: "quiet" },
  },
  {
    phrasing: "A couple, out on the patio",
    expected: { partySize: "2", seatingPreference: "patio" },
  },
  { phrasing: "Walk-in for Singh, party of 3", expected: { partySize: "3", guestName: "Singh" } },
];

export const WALK_IN_REJECTED: RejectedFixture = {
  phrasing: "Party of zero",
  patch: { partySize: "0" },
  field: "partySize",
  reason: "positive whole number",
};

/** The edit drawer on a booking from 19:00 to 20:30 for 4 at table t6. */
export const EDIT_DRAFT: Readonly<Record<string, string>> = {
  startTime: "19:00",
  endTime: "20:30",
  partySize: "4",
  tableId: "t6",
  notes: "",
  occasion: "none",
  seatingPreference: "no_preference",
};

export const EDIT_FIXTURES: readonly ChatFixture[] = [
  { phrasing: "Move it to 8 pm", expected: { startTime: "20:00" } },
  { phrasing: "8 pm to 9:30", expected: { startTime: "20:00", endTime: "21:30" } },
  { phrasing: "Note a nut allergy", expected: { notes: "Nut allergy" } },
  { phrasing: "Make it five", expected: { partySize: "5" } },
  {
    phrasing: "It's a birthday, put a candle on dessert",
    expected: { occasion: "birthday", notes: "Candle on the dessert" },
  },
  { phrasing: "Give them a booth", expected: { seatingPreference: "booth" } },
  {
    phrasing: "Two of them now, move to the two top",
    expected: { partySize: "2", tableId: "t2" },
  },
  { phrasing: "End at 9", expected: { endTime: "21:00" } },
  { phrasing: "They want somewhere quiet", expected: { seatingPreference: "quiet" } },
  {
    phrasing: "Anniversary, 7:30 to 9",
    expected: { startTime: "19:30", endTime: "21:00", occasion: "anniversary" },
  },
];

export const EDIT_REJECTED: RejectedFixture = {
  phrasing: "End it at 6 pm",
  patch: { endTime: "18:00" },
  field: "endTime",
  reason: "18:00 is not after the 19:00 start; nothing was changed",
};

/** The guest drawer in edit mode on a guest with no contact details, tags or dietary needs. */
export const GUEST_DRAFT: Readonly<Record<string, string>> = {
  name: "Ana Garcia",
  email: "",
  phone: "",
  notes: "",
  tags: "",
  dietaryRestrictions: "",
};

export const GUEST_FIXTURES: readonly ChatFixture[] = [
  {
    phrasing: "Ana's phone is 555 0142, she's vegetarian",
    expected: { phone: "555 0142", dietaryRestrictions: "vegetarian" },
  },
  { phrasing: "Her email is ana@example.com", expected: { email: "ana@example.com" } },
  { phrasing: "Note that she prefers the patio", expected: { notes: "Prefers the patio" } },
  { phrasing: "Tag her as a regular", expected: { tags: "regular" } },
  { phrasing: "She's vegan and nut-free", expected: { dietaryRestrictions: "vegan, nut-free" } },
  {
    phrasing: "Gluten free and dairy free",
    expected: { dietaryRestrictions: "gluten-free, dairy-free" },
  },
  { phrasing: "Rename her Ana Maria Garcia", expected: { name: "Ana Maria Garcia" } },
  {
    phrasing: "She eats halal, tag her VIP",
    expected: { dietaryRestrictions: "halal", tags: "VIP" },
  },
  {
    phrasing: "Phone +1 (555) 010-7788, email ana.g@example.com",
    expected: { phone: "+1 (555) 010-7788", email: "ana.g@example.com" },
  },
  {
    phrasing: "She keeps kosher and avoids shellfish",
    expected: { dietaryRestrictions: "kosher, shellfish-free" },
  },
];

export const GUEST_REJECTED: RejectedFixture = {
  phrasing: "Her email is ana at example",
  patch: { email: "ana at example" },
  field: "email",
  reason: "valid email",
};

/** PRD success criterion 2: counts the phrasings whose proposed patch equals the expected one. */
export function scoreFixtures(
  fixtures: readonly ChatFixture[],
  proposed: ReadonlyArray<Readonly<Record<string, string>> | null>
): { matched: number; total: number; pass: boolean } {
  const matched = fixtures.filter((fixture, i) => {
    const got = proposed[i];
    const want = fixture.expected;
    return (
      got !== null &&
      got !== undefined &&
      Object.keys(want).length === Object.keys(got).length &&
      Object.entries(want).every(([field, value]) => got[field] === value)
    );
  }).length;
  return { matched, total: fixtures.length, pass: matched >= FIXTURE_PASS_THRESHOLD };
}
