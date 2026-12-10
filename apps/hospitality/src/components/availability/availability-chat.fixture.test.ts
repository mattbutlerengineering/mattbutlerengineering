import { describe, it, expect, vi } from "vitest";
import { defaultT } from "../../i18n/default-t.js";
import type { FormChatAdapter } from "../form-chat/form-chat-adapter.js";
import {
  scoreFixtures,
  type ChatFixture,
  type RejectedFixture,
} from "../form-chat/other-forms-chat.fixture.js";
import { FIXTURE_TODAY } from "../reservations/new-reservation-chat.fixture.js";
import { emptyRow } from "./add-dates-draft.js";
import { createBookingRulesChatAdapter } from "./booking-rules-chat-adapter.js";
import { createCloseChatAdapter } from "./close-chat-adapter.js";
import { createHoursChatAdapter } from "./hours-chat-adapter.js";
import { weekdayLabel } from "./hours-chat-patch.js";
import { emptyService, type QuickSetupDraft, type ServiceDraft } from "./quick-setup-draft.js";
import { createSpecialDatesChatAdapter } from "./special-dates-chat-adapter.js";
import {
  BOOKING_RULES_DRAFT,
  BOOKING_RULES_FIXTURES,
  BOOKING_RULES_REJECTED,
  CLOSE_DRAFT,
  CLOSE_FIXTURES,
  CLOSE_REJECTED,
  REGULAR_HOURS_DRAFT,
  REGULAR_HOURS_FIXTURES,
  REGULAR_HOURS_REJECTED,
  SEASONAL_HOURS_DRAFT,
  SEASONAL_HOURS_FIXTURES,
  SEASONAL_HOURS_REJECTED,
  SPECIAL_DATES_DRAFT,
  SPECIAL_DATES_FIXTURES,
  SPECIAL_DATES_REJECTED,
} from "./availability-chat.fixture.js";

const service = (id: string, name: string, opens: string, closes: string): ServiceDraft => ({
  ...emptyService(id),
  name,
  opens,
  lastSeating: name === "Lunch" ? "14:00" : "21:30",
  closes,
});

const WEEK: QuickSetupDraft = {
  services: [service("s1", "Lunch", "11:30", "15:00"), service("s2", "Dinner", "17:00", "23:00")],
  days: [0, 1, 2, 3, 4, 5, 6],
};

function bookingRules() {
  const setters = { setForm: vi.fn() };
  const adapter = createBookingRulesChatAdapter({
    form: {
      daysAhead: "60",
      noticeHours: "2",
      largestParty: "8",
      pacingCovers: "",
      pacingMinutes: "",
    },
    t: defaultT,
    ...setters,
  });
  return { adapter, setters };
}

function specialDates() {
  const setters = { onChange: vi.fn() };
  const adapter = createSpecialDatesChatAdapter({
    form: { rows: [emptyRow("r1", "")], shareMessage: false, sharedMessage: "" },
    today: FIXTURE_TODAY,
    t: defaultT,
    newKey: () => "new-key",
    ...setters,
  });
  return { adapter, setters };
}

function close() {
  const setters = { onChange: vi.fn() };
  const adapter = createCloseChatAdapter({
    form: {
      what: { kind: "venue" },
      when: { kind: "date", date: "" },
      fromMinute: null,
      staffNote: "",
      guestMessage: "",
    },
    today: FIXTURE_TODAY,
    t: defaultT,
    busy: false,
    services: [
      { id: "vs-lunch", name: "Lunch" },
      { id: "vs-dinner", name: "Dinner" },
    ],
    ...setters,
  });
  return { adapter, setters };
}

function hours(form: "regularHours" | "seasonalHours") {
  const setters = {
    onChange: vi.fn(),
    setName: vi.fn(),
    setStartsOn: vi.fn(),
    setEndsOn: vi.fn(),
  };
  const { onChange, ...scheduleSetters } = setters;
  const seasonal = form === "seasonalHours";
  const adapter = createHoursChatAdapter({
    form,
    // A new schedule shows no days until Starting is set.
    draft: seasonal ? { ...WEEK, days: [] } : WEEK,
    onChange,
    t: defaultT,
    weekdayName: (day) => weekdayLabel(day, "en-US"),
    newId: () => "new-1",
    ...(seasonal
      ? {
          schedule: {
            name: "",
            startsOn: null,
            endsOn: null,
            datesEditable: true,
            daysOnceStarted: WEEK.days,
            ...scheduleSetters,
          },
        }
      : {}),
  });
  return { adapter, setters };
}

type Make = () => {
  adapter: FormChatAdapter;
  setters: Record<string, ReturnType<typeof vi.fn>>;
};

const FORMS: ReadonlyArray<
  readonly [string, Make, Readonly<Record<string, string>>, readonly ChatFixture[], RejectedFixture]
> = [
  [
    "booking rules",
    bookingRules,
    BOOKING_RULES_DRAFT,
    BOOKING_RULES_FIXTURES,
    BOOKING_RULES_REJECTED,
  ],
  [
    "special dates",
    specialDates,
    SPECIAL_DATES_DRAFT,
    SPECIAL_DATES_FIXTURES,
    SPECIAL_DATES_REJECTED,
  ],
  ["close", close, CLOSE_DRAFT, CLOSE_FIXTURES, CLOSE_REJECTED],
  [
    "regular hours",
    () => hours("regularHours"),
    REGULAR_HOURS_DRAFT,
    REGULAR_HOURS_FIXTURES,
    REGULAR_HOURS_REJECTED,
  ],
  [
    "seasonal hours",
    () => hours("seasonalHours"),
    SEASONAL_HOURS_DRAFT,
    SEASONAL_HOURS_FIXTURES,
    SEASONAL_HOURS_REJECTED,
  ],
];

describe.each(FORMS)("%s fixtures", (_name, make, draft, fixtures, rejected) => {
  it("sends the live run the draft the form itself would send", () => {
    expect(make().adapter.draftOf()).toEqual(draft);
  });

  it("has ten phrasings, each stating at least one field", () => {
    expect(fixtures).toHaveLength(10);
    for (const { phrasing, expected } of fixtures) {
      expect(phrasing.length).toBeGreaterThan(3);
      expect(Object.keys(expected).length).toBeGreaterThan(0);
    }
  });

  it.each(fixtures.map((f) => [f.phrasing, f.expected] as const))(
    "the expected patch for %s passes the adapter",
    async (_phrasing, expected) => {
      const { adapter } = make();
      const out = await adapter.validate(
        { form: adapter.form, data: { ...expected } },
        { draft: { ...draft } }
      );
      expect(out).toEqual({ kind: "applied", data: expected });
    }
  );

  it("shows the reason for a rejected patch and applies nothing", async () => {
    const { adapter, setters } = make();
    const out = await adapter.validate(
      { form: adapter.form, data: { ...rejected.patch } },
      { draft: { ...draft } }
    );
    expect(out.kind).toBe("rejected");
    const errors = out.kind === "rejected" ? out.errors : {};
    expect(Object.keys(errors)).toContain(rejected.field);
    expect(errors[rejected.field]).toContain(rejected.reason);
    for (const setter of Object.values(setters)) expect(setter).not.toHaveBeenCalled();
  });

  it("scores its own exact patches 10 of 10", () => {
    const exact = fixtures.map((f) => ({ ...f.expected }));
    expect(scoreFixtures(fixtures, exact)).toEqual({ matched: 10, total: 10, pass: true });
  });
});
