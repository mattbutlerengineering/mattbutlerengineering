import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type * as Rialto from "@mattbutlerengineering/rialto";
import { streamNDJSON } from "@mbe/api-client/streaming";
import { reportHandledError } from "@mbe/sentry/react";
import { VenueOnboardingPage } from "./VenueOnboardingPage";
import { OnboardingWizardProvider } from "../components/venue-onboarding/OnboardingWizardContext";
import { ONBOARDING_DRAFT_KEY } from "../components/venue-onboarding/onboarding-draft-storage";
import type { OnboardingWizardData } from "../components/venue-onboarding/useOnboardingWizard";

// Chat beside the onboarding form (#9474). The server route is mocked at the NDJSON stream.

vi.mock("../hooks/useTables.js", () => ({
  useTables: () => ({ data: undefined, isLoading: false, error: null, refetch: vi.fn() }),
}));

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({
    accessToken: "mock-token",
    user: { id: "user-a", name: "Test User" },
    signOut: vi.fn(),
  }),
}));

const mockApiClient = { venues: { getBySlug: vi.fn(), create: vi.fn() } };
vi.mock("../hooks/useApiClient.js", () => ({ useApiClient: () => mockApiClient }));

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    venues: [],
    selectedVenueId: null,
    setVenueId: vi.fn(),
    refetchVenues: vi.fn(),
  }),
}));

vi.mock("@mbe/api-client/streaming", () => ({ streamNDJSON: vi.fn() }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn(), reportApiError: vi.fn() }));

// The real Autocomplete and Select are popups; plain selects keep the form drivable here.
vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<typeof Rialto>()),
  useToast: () => ({ toast: vi.fn(), dismiss: vi.fn() }),
  Autocomplete: ({
    label,
    options,
    value,
    onChange,
    onSelect,
  }: {
    label?: string;
    options?: { value: string; label: string }[];
    value?: string;
    onChange?: (value: string) => void;
    onSelect?: (option: { value: string; label: string }) => void;
  }) => (
    <select
      aria-label={label}
      value={options?.find((o) => o.label === value)?.value ?? ""}
      onChange={(e) => {
        const option = options?.find((o) => o.value === e.target.value);
        if (option) {
          onChange?.(option.label);
          onSelect?.(option);
        }
      }}
    >
      <option value="">Select...</option>
      {options?.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
  Select: ({
    label,
    options,
    value,
    onChange,
  }: {
    label?: string;
    options?: { value: string; label: string }[];
    value?: string;
    onChange?: (value: string) => void;
  }) => (
    <select aria-label={label} value={value} onChange={(e) => onChange?.(e.target.value)}>
      {options?.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

const mockStream = vi.mocked(streamNDJSON);

function replyWith(...lines: unknown[]) {
  mockStream.mockImplementation(async function* () {
    for (const line of lines) yield line;
  } as unknown as typeof streamNDJSON);
}

function patchLine(step: string, data: Record<string, string>) {
  return { type: "onboarding_patch", patch: { step, data } };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <OnboardingWizardProvider>
        <VenueOnboardingPage />
      </OnboardingWizardProvider>
    </MemoryRouter>
  );
}

function goToLocationStep() {
  fireEvent.change(screen.getByLabelText("Venue Name"), { target: { value: "Bistro" } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  // A known starting point whatever time zone the test machine runs in.
  fireEvent.change(screen.getByLabelText("Timezone"), { target: { value: "America/New_York" } });
}

function goToHoursStep() {
  goToLocationStep();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
}

function goToSettingsStep() {
  goToHoursStep();
  fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
  fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
}

function goToFloorPlanStep() {
  goToSettingsStep();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
}

async function say(text: string) {
  fireEvent.change(screen.getByRole("textbox", { name: /message|chat/i }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

/** Every live region's text: the hours card and floor plan have regions of their own. */
function liveStatus(): string {
  return screen
    .queryAllByRole("status")
    .map((node) => node.textContent ?? "")
    .join("");
}

// The floor plan step reads the viewport; a narrow one renders the read-only preview band.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }),
});

function selectValue(label: string): string {
  return (screen.getByLabelText(label) as HTMLSelectElement).value;
}

beforeEach(() => {
  vi.clearAllMocks();
  replyWith();
});

describe("onboarding chat beside the form", () => {
  it("leads the location, hours, settings and floor plan steps with a chat; the name and Launch show the form only", () => {
    renderPage();
    // The venue's name is the owner's own: no chat, no model call.
    expect(screen.queryByRole("log")).toBeNull();

    goToLocationStep();
    expect(screen.getByRole("log")).toBeTruthy();
    expect(screen.getByLabelText("Timezone")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("log")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Dinner Tuesday to Saturday, 5 to 10:30" })
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
    fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("log")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(
      screen.getByRole("button", { name: "A casual bistro, a bit bigger than cozy" })
    ).toBeTruthy();

    // Showing a chat is not a model call: nothing is sent until the owner writes.
    expect(mockStream).not.toHaveBeenCalled();
  });

  it("makes no model call until the owner sends a message on a chat step", () => {
    renderPage();
    goToSettingsStep();
    expect(mockStream).not.toHaveBeenCalled();
  });

  it("offers a starter prompt for the step", () => {
    renderPage();
    goToLocationStep();
    expect(screen.getByRole("button", { name: "We're in Lisbon and charge euros" })).toBeTruthy();
  });

  it("fills the form from an applied patch, marks the fields and announces them once", async () => {
    replyWith(
      { type: "text", content: "Lisbon it is." },
      patchLine("locationTime", { ianaTimezone: "Europe/Lisbon", currencyCode: "EUR" })
    );
    renderPage();
    goToLocationStep();

    await say("We're a bistro in Lisbon");

    await waitFor(() => expect(selectValue("Timezone")).toBe("Europe/Lisbon"));
    expect(selectValue("Currency")).toBe("EUR");
    expect(screen.getAllByText("Filled from chat")).toHaveLength(2);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Time zone and currency filled from chat");
  });

  it("shows validator errors in the chat and leaves the form alone when a patch is rejected", async () => {
    replyWith(patchLine("locationTime", { ianaTimezone: "" }));
    renderPage();
    goToLocationStep();

    await say("no time zone please");

    const log = screen.getByRole("log");
    await waitFor(() => expect(within(log).getByText(/I left your form as it was/)).toBeTruthy());
    expect(selectValue("Timezone")).toBe("America/New_York");
    expect(screen.queryByText("Filled from chat")).toBeNull();
  });

  it("ignores a malformed patch and reports it", async () => {
    replyWith({ type: "text", content: "Sure." }, patchLine("locationTime", { notAField: "x" }));
    renderPage();
    goToLocationStep();

    await say("whatever");

    await waitFor(() => expect(reportHandledError).toHaveBeenCalledTimes(1));
    expect(selectValue("Timezone")).toBe("America/New_York");
  });

  it("sends a hand edit as the draft on the next request, with only this step's history", async () => {
    renderPage();
    goToLocationStep();

    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "GBP" } });
    await say("hello");

    await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(1));
    const request = mockStream.mock.calls[0]?.[0] as unknown as {
      url: string;
      body: { step: string; draft: Record<string, string>; messages: { role: string }[] };
    };
    expect(request.url).toBe("/api/gen/onboarding");
    expect(request.body.step).toBe("locationTime");
    expect(request.body.draft).toEqual({
      ianaTimezone: "America/New_York",
      currencyCode: "GBP",
    });
    expect(request.body.messages).toEqual([{ role: "user", content: "hello" }]);
  });

  it("starts each step with a fresh conversation and its own draft", async () => {
    renderPage();
    goToSettingsStep();

    await say("big parties");

    await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(1));
    const request = mockStream.mock.calls[0]?.[0] as unknown as {
      body: { step: string; draft: Record<string, string>; messages: unknown[] };
    };
    expect(request.body.step).toBe("settings");
    expect(request.body.draft).toEqual({
      defaultReservationDuration: "90",
      maxPartySize: "8",
      advanceBookingDays: "30",
    });
    expect(request.body.messages).toHaveLength(1);
  });

  it("fills the settings fields from a settings patch", async () => {
    replyWith(
      patchLine("settings", {
        defaultReservationDuration: "120",
        maxPartySize: "12",
        advanceBookingDays: "60",
      })
    );
    renderPage();
    goToSettingsStep();

    await say("long dinners, big tables");

    await waitFor(() =>
      expect(screen.getByRole("spinbutton", { name: /^Largest party/ })).toHaveProperty(
        "value",
        "12"
      )
    );
    expect(
      screen.getByRole("spinbutton", { name: /^Default Reservation Duration/ })
    ).toHaveProperty("value", "120");
    expect(screen.getByRole("status").textContent).toBe(
      "Reservation length, largest party, and days ahead filled from chat"
    );
    // The summary says what each number means.
    expect(
      screen.getByText(
        "Reservation length: 120 min · Parties up to 12 · Bookable up to 60 days ahead"
      )
    ).toBeTruthy();
  });

  it("fills the hours card from an hours patch, so Next is allowed, and says what it filled", async () => {
    replyWith(
      patchLine("hours", {
        serviceName: "Dinner",
        opens: "17:00",
        closes: "22:30",
        days: "tue,wed,thu,fri,sat",
      })
    );
    renderPage();
    goToHoursStep();

    await say("Dinner Tuesday to Saturday, 5 to 10:30");

    await waitFor(() =>
      expect(liveStatus()).toBe(
        "Service name, opening time, closing time, last seating, and open days filled from chat"
      )
    );
    const chat = screen.getByRole("region", { name: "Setup assistant" });
    expect(within(chat).getByText(/Service: Dinner · Opens 17:00 · Closes 22:30/)).toBeTruthy();
    // Hours have no "Filled from chat" marks, so there is no Review action to land nowhere.
    expect(
      within(chat).queryByRole("button", { name: "Review the fields filled from chat" })
    ).toBeNull();

    // The step's own gate accepts what the chat filled: Next moves on to Settings.
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("button", { name: /Parties up to 8/ })).toBeTruthy();
  });

  it("refuses hours the card would flag, in friendly words, and applies nothing", async () => {
    replyWith(patchLine("hours", { opens: "5pm" }));
    renderPage();
    goToHoursStep();

    await say("open at 5pm");

    const log = screen.getByRole("log");
    await waitFor(() =>
      expect(within(log).getByText(/"5pm" isn't a 24-hour time like 17:30/)).toBeTruthy()
    );
    expect(liveStatus()).toBe("");
  });

  it("picks the floor plan room from a floor plan patch, as the picker would", async () => {
    replyWith(patchLine("floorPlan", { templateId: "cafe", roomSize: "standard" }));
    renderPage();
    goToFloorPlanStep();

    await say("a cafe, medium size");

    await waitFor(() => expect(liveStatus()).toBe("Room layout and room size filled from chat"));
    const chat = screen.getByRole("region", { name: "Setup assistant" });
    expect(within(chat).getByText("Room: Café · Size: Standard")).toBeTruthy();
    // The step's gate is satisfied: Next reaches Launch, where there is no chat.
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.queryByRole("log")).toBeNull();
  });

  it("sends the step's values as flat strings for hours and floor plan", async () => {
    renderPage();
    goToHoursStep();
    await say("hello");
    await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(1));
    const request = mockStream.mock.calls[0]?.[0] as unknown as {
      body: { step: string; draft: Record<string, string> };
    };
    expect(request.body.step).toBe("hours");
    expect(request.body.draft).toEqual({
      serviceName: "",
      opens: "",
      closes: "",
      lastSeating: "",
      days: "",
    });
  });

  it("steps aside on the ceiling line: a calm note, no chat, and the form still works", async () => {
    replyWith({ type: "onboarding_ceiling", fallback: "form", ceilingUsd: 0.05 });
    renderPage();
    goToLocationStep();

    await say("anything");

    // The note is on the page and, once, in the live region.
    await waitFor(() =>
      expect(screen.getAllByText("Let's finish this step with the form.")).toHaveLength(2)
    );
    expect(screen.getByRole("status").textContent).toBe("Let's finish this step with the form.");
    expect(screen.queryByRole("log")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    // The ceiling is final: no way back to the chat.
    expect(screen.queryByRole("button", { name: "Try chat again" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "CAD" } });
    expect(selectValue("Currency")).toBe("CAD");
  });

  it("steps aside when the stream fails, and offers to try the chat again", async () => {
    mockStream.mockImplementation(async function* () {
      yield { type: "text", content: "..." };
      throw new Error("This UI is too large");
    } as unknown as typeof streamNDJSON);
    renderPage();
    goToLocationStep();

    await say("anything");

    await waitFor(() =>
      expect(screen.getAllByText("Let's finish this step with the form.")).toHaveLength(2)
    );
    expect(screen.queryByRole("log")).toBeNull();

    replyWith();
    fireEvent.click(screen.getByRole("button", { name: "Try chat again" }));
    expect(screen.getByRole("log")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try chat again" })).toBeNull();
  });

  it("refuses a time zone the form cannot show, in friendly words, and applies nothing", async () => {
    replyWith(patchLine("locationTime", { ianaTimezone: "America/Detroit" }));
    renderPage();
    goToLocationStep();

    await say("Detroit");

    const log = screen.getByRole("log");
    await waitFor(() =>
      expect(within(log).getByText(/time zone "America\/Detroit" isn't in the list/)).toBeTruthy()
    );
    expect(selectValue("Timezone")).toBe("America/New_York");
    expect(screen.queryByText("Filled from chat")).toBeNull();
  });

  it("applies both patches of one response, the second over the first", async () => {
    replyWith(
      patchLine("locationTime", { ianaTimezone: "Europe/Lisbon" }),
      patchLine("locationTime", { currencyCode: "EUR" })
    );
    renderPage();
    goToLocationStep();

    await say("Lisbon, euros");

    await waitFor(() => expect(selectValue("Currency")).toBe("EUR"));
    expect(selectValue("Timezone")).toBe("Europe/Lisbon");
  });

  it("summarises what was filled in the chat, and Review moves focus to the first filled field", async () => {
    replyWith(patchLine("locationTime", { ianaTimezone: "Europe/Lisbon", currencyCode: "EUR" }));
    renderPage();
    goToLocationStep();

    await say("Lisbon, euros");

    const chat = screen.getByRole("region", { name: "Setup assistant" });
    await waitFor(() =>
      expect(within(chat).getByText("Time zone: Lisbon · Currency: EUR")).toBeTruthy()
    );
    fireEvent.click(
      within(chat).getByRole("button", { name: "Review the fields filled from chat" })
    );
    expect(document.activeElement).toBe(
      screen.getByLabelText("Timezone").closest("[data-filled-from-chat]")
    );
  });

  describe("one sentence for both hours and settings (#11223)", () => {
    const SENTENCE = "60-seat bistro open 5 to 10, Tuesday to Sunday";
    const HOURS = { opens: "17:00", closes: "22:00", days: "tue,wed,thu,fri,sat,sun" };
    // The stubbed model's reading of "60-seat". Settings has no seat count; see the PR body.
    const SETTINGS = { maxPartySize: "60" };
    const DAYS = [2, 3, 4, 5, 6, 0];

    function wizardData() {
      const raw = window.localStorage.getItem(ONBOARDING_DRAFT_KEY) ?? "";
      return (JSON.parse(raw) as { draft: { data: OnboardingWizardData } }).draft.data;
    }

    function expectSentenceLanded(before: OnboardingWizardData) {
      const after = wizardData();
      const service = after.hoursDraft.services[0];
      expect(service).toMatchObject({ opens: "17:00", closes: "22:00" });
      expect(service?.name).toBe(before.hoursDraft.services[0]?.name);
      expect([...after.hoursDraft.days].sort()).toEqual([...DAYS].sort());
      expect(after.settings).toEqual({ ...before.settings, maxPartySize: "60" });
      expect(after.basicInfo).toEqual(before.basicInfo);
      expect(after.locationTime).toEqual(before.locationTime);
      expect(after.floorPlan).toEqual(before.floorPlan);
      expect(mockStream).toHaveBeenCalledTimes(1);
      expect(mockApiClient.venues.create).not.toHaveBeenCalled();
    }

    it("sent on the hours step, fills the hours card and carries settings forward", async () => {
      replyWith(patchLine("hours", HOURS), patchLine("settings", SETTINGS));
      renderPage();
      goToHoursStep();
      const before = wizardData();

      await say(SENTENCE);

      await waitFor(() => expect(wizardData().settings.maxPartySize).toBe("60"));
      expectSentenceLanded(before);
      expect(reportHandledError).not.toHaveBeenCalled();
      // Both halves are said where the owner is, including the one that landed elsewhere.
      const chat = screen.getByRole("region", { name: "Setup assistant" });
      expect(within(chat).getByText(/Opens 17:00 .* Parties up to 60/)).toBeTruthy();
      expect(liveStatus()).toBe(
        "Opening time, closing time, last seating, open days, and largest party filled from chat"
      );
      // Hours have no marked fields here, so there is no Review action to land nowhere.
      expect(
        within(chat).queryByRole("button", { name: "Review the fields filled from chat" })
      ).toBeNull();
    });

    it("sent on the settings step, fills settings and carries the hours back", async () => {
      replyWith(patchLine("settings", SETTINGS), patchLine("hours", HOURS));
      renderPage();
      // Lunch, not Dinner: the Dinner preset is already 5 to 10, which would prove nothing.
      goToHoursStep();
      fireEvent.click(screen.getByRole("button", { name: "Lunch" }));
      fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      const before = wizardData();

      await say(SENTENCE);

      await waitFor(() => expect(wizardData().hoursDraft.services[0]?.opens).toBe("17:00"));
      expectSentenceLanded(before);
      expect(reportHandledError).not.toHaveBeenCalled();
      expect(wizardData().operatingHours).toMatchObject({
        sunday: { open: "17:00", close: "22:00" },
      });
      expect(screen.getByRole("spinbutton", { name: /^Largest party/ })).toHaveProperty(
        "value",
        "60"
      );
      expect(screen.getAllByText("Filled from chat")).toHaveLength(1);
    });

    it("shows the carried field as filled from chat on its own step", async () => {
      replyWith(patchLine("hours", HOURS), patchLine("settings", SETTINGS));
      renderPage();
      goToHoursStep();
      fireEvent.click(screen.getByRole("button", { name: "Dinner" }));

      await say(SENTENCE);
      await waitFor(() => expect(wizardData().settings.maxPartySize).toBe("60"));
      fireEvent.click(screen.getByRole("button", { name: "Next" }));

      expect(screen.getByRole("spinbutton", { name: /^Largest party/ })).toHaveProperty(
        "value",
        "60"
      );
      expect(screen.getAllByText("Filled from chat")).toHaveLength(1);
    });

    it("names the other step when its half is refused, and keeps this step's half", async () => {
      replyWith(patchLine("hours", HOURS), patchLine("settings", { maxPartySize: "150" }));
      renderPage();
      goToHoursStep();

      await say(SENTENCE);

      const log = screen.getByRole("log");
      await waitFor(() =>
        expect(
          within(log).getByText(/doesn't fit the Settings step .* so I didn't change that step/)
        ).toBeTruthy()
      );
      expect(wizardData().settings.maxPartySize).toBe("8");
      expect(wizardData().hoursDraft.services[0]?.opens).toBe("17:00");
    });

    it("replaces the last turn's marks on the next message instead of piling them up", async () => {
      replyWith(patchLine("settings", SETTINGS));
      renderPage();
      goToSettingsStep();
      await say("parties of sixty");
      await waitFor(() => expect(liveStatus()).toBe("Largest party filled from chat"));

      replyWith(patchLine("settings", { advanceBookingDays: "14" }));
      await say("two weeks ahead");

      await waitFor(() => expect(liveStatus()).toBe("Days ahead filled from chat"));
      expect(screen.getAllByText("Filled from chat")).toHaveLength(1);
    });
  });

  it("clears a field's mark, and its summary entry, when the owner edits that field", async () => {
    replyWith(patchLine("locationTime", { ianaTimezone: "Europe/Lisbon", currencyCode: "EUR" }));
    renderPage();
    goToLocationStep();

    await say("Lisbon, euros");
    await waitFor(() => expect(screen.getAllByText("Filled from chat")).toHaveLength(2));

    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "GBP" } });

    expect(screen.getAllByText("Filled from chat")).toHaveLength(1);
    expect(screen.queryByText(/Currency: EUR/)).toBeNull();
  });
});
