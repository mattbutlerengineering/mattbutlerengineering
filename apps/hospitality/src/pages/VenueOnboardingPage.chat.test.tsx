import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type * as Rialto from "@mattbutlerengineering/rialto";
import { streamNDJSON } from "@mbe/api-client/streaming";
import { reportHandledError } from "@mbe/sentry/react";
import { VenueOnboardingPage } from "./VenueOnboardingPage";
import { OnboardingWizardProvider } from "../components/venue-onboarding/OnboardingWizardContext";

// Chat beside the onboarding form (#9474). The server route is mocked at the NDJSON stream.

vi.mock("../hooks/useTableCombinations.js", () => ({
  useTableCombinations: () => ({ data: [] }),
}));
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

const mockApiClient = { venues: { getBySlug: vi.fn() } };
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
  fireEvent.click(screen.getByRole("button", { name: /^Next:/ }));
  // A known starting point whatever time zone the test machine runs in.
  fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "America/New_York" } });
}

function goToHoursStep() {
  goToLocationStep();
  fireEvent.click(screen.getByRole("button", { name: /^Next:/ }));
}

function goToSettingsStep() {
  goToHoursStep();
  fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
  fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
  fireEvent.click(screen.getByRole("button", { name: /^Next:/ }));
}

function goToFloorPlanStep() {
  goToSettingsStep();
  fireEvent.click(screen.getByRole("button", { name: /^Next:/ }));
}

async function say(text: string) {
  fireEvent.change(screen.getByRole("textbox", { name: /message|chat/i }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

/** The page's own `LiveStatus` (it sets aria-live), not the chat panel's reply region. */
function pageStatus(): HTMLElement {
  const region = screen
    .getAllByRole("status")
    .find((node) => node.getAttribute("aria-live") === "polite");
  if (!region) throw new Error("no page live status region");
  return region;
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

/** The chat's "Filled in" list, one phrase per field. */
function filledList(chat: HTMLElement): string {
  return within(within(chat).getByRole("list", { name: "Filled in" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent)
    .join(" · ");
}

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
    expect(screen.queryByRole("group", { name: "Chat" })).toBeNull();

    goToLocationStep();
    expect(screen.getByRole("group", { name: "Chat" })).toBeTruthy();
    expect(screen.getByLabelText("Time zone")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Next:/ }));
    expect(screen.getByRole("group", { name: "Chat" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Dinner Tuesday to Saturday, 5 to 10:30" })
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
    fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
    fireEvent.click(screen.getByRole("button", { name: /^Next:/ }));
    expect(screen.getByRole("group", { name: "Chat" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Next:/ }));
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

    await waitFor(() => expect(selectValue("Time zone")).toBe("Europe/Lisbon"));
    expect(selectValue("Currency")).toBe("EUR");
    expect(screen.getAllByText("Filled from chat")).toHaveLength(2);
    const status = pageStatus();
    expect(status.textContent).toBe("Time zone and currency filled from chat");
  });

  it("shows validator errors in the chat and leaves the form alone when a patch is rejected", async () => {
    replyWith(patchLine("locationTime", { ianaTimezone: "" }));
    renderPage();
    goToLocationStep();

    await say("no time zone please");

    const log = screen.getByRole("group", { name: "Chat" });
    await waitFor(() => expect(within(log).getByText(/I left your form as it was/)).toBeTruthy());
    expect(selectValue("Time zone")).toBe("America/New_York");
    expect(screen.queryByText("Filled from chat")).toBeNull();
  });

  it("ignores a malformed patch and reports it", async () => {
    replyWith({ type: "text", content: "Sure." }, patchLine("locationTime", { notAField: "x" }));
    renderPage();
    goToLocationStep();

    await say("whatever");

    await waitFor(() => expect(reportHandledError).toHaveBeenCalledTimes(1));
    expect(selectValue("Time zone")).toBe("America/New_York");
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
    expect(pageStatus().textContent).toBe(
      "Reservation length, largest party, and days ahead filled from chat"
    );
    // The summary says what each number means.
    expect(filledList(screen.getByRole("region", { name: "Setup assistant" }))).toBe(
      "Reservation length: 120 min · Parties up to 12 · Bookable up to 60 days ahead"
    );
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
    expect(filledList(chat)).toContain("Service: Dinner · Opens 17:00 · Closes 22:30");
    // Hours have no "Filled from chat" marks, so Review goes to the form's heading.
    fireEvent.click(
      within(chat).getByRole("button", { name: "Review the fields filled from chat" })
    );
    expect(document.activeElement?.textContent).toContain("Regular hours");

    // The step's own gate accepts what the chat filled: Next moves on to Settings.
    fireEvent.click(screen.getByRole("button", { name: /^Next:/ }));
    expect(screen.getByRole("button", { name: /Parties up to 8/ })).toBeTruthy();
  });

  it("refuses hours the card would flag, in friendly words, and applies nothing", async () => {
    replyWith(patchLine("hours", { opens: "5pm" }));
    renderPage();
    goToHoursStep();

    await say("open at 5pm");

    const log = screen.getByRole("group", { name: "Chat" });
    await waitFor(() =>
      expect(within(log).getByText(/"5pm" isn't a 24-hour time like 17:30/)).toBeTruthy()
    );
    // The page announces nothing was applied. The panel's own region may already say "Reply ready".
    expect(pageStatus().textContent).toBe("");
  });

  it("picks the floor plan room from a floor plan patch, as the picker would", async () => {
    replyWith(patchLine("floorPlan", { templateId: "cafe", roomSize: "standard" }));
    renderPage();
    goToFloorPlanStep();

    await say("a cafe, medium size");

    await waitFor(() => expect(liveStatus()).toBe("Room layout and room size filled from chat"));
    const chat = screen.getByRole("region", { name: "Setup assistant" });
    expect(filledList(chat)).toBe("Room: Café · Size: Standard");
    // The step's gate is satisfied: Next reaches Launch, where there is no chat.
    fireEvent.click(screen.getByRole("button", { name: /^Next:/ }));
    expect(screen.queryByRole("group", { name: "Chat" })).toBeNull();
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
    expect(pageStatus().textContent).toBe("Let's finish this step with the form.");
    expect(screen.queryByRole("group", { name: "Chat" })).toBeNull();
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
    expect(screen.queryByRole("group", { name: "Chat" })).toBeNull();

    replyWith();
    fireEvent.click(screen.getByRole("button", { name: "Try chat again" }));
    expect(screen.getByRole("group", { name: "Chat" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try chat again" })).toBeNull();
  });

  it("refuses a time zone the form cannot show, in friendly words, and applies nothing", async () => {
    replyWith(patchLine("locationTime", { ianaTimezone: "America/Detroit" }));
    renderPage();
    goToLocationStep();

    await say("Detroit");

    const log = screen.getByRole("group", { name: "Chat" });
    await waitFor(() =>
      expect(within(log).getByText(/time zone "America\/Detroit" isn't in the list/)).toBeTruthy()
    );
    expect(selectValue("Time zone")).toBe("America/New_York");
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
    expect(selectValue("Time zone")).toBe("Europe/Lisbon");
  });

  it("summarises what was filled in the chat, and Review moves focus to the first filled field", async () => {
    replyWith(patchLine("locationTime", { ianaTimezone: "Europe/Lisbon", currencyCode: "EUR" }));
    renderPage();
    goToLocationStep();

    await say("Lisbon, euros");

    const chat = screen.getByRole("region", { name: "Setup assistant" });
    await waitFor(() => expect(filledList(chat)).toBe("Time zone: Lisbon · Currency: EUR"));
    fireEvent.click(
      within(chat).getByRole("button", { name: "Review the fields filled from chat" })
    );
    expect(document.activeElement).toBe(
      screen.getByLabelText("Time zone").closest("[data-filled-from-chat]")
    );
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

// #11223: one sentence spans two steps. The stub stands in for the model's one call, which
// proposes one patch per step it has facts for; each passes its own step's validator.
describe("one sentence fills hours and settings", () => {
  const SENTENCE = "60-seat bistro open 5 to 10, Tuesday to Sunday";
  const CROSS_STEP_REPLY = [
    patchLine("hours", { opens: "17:00", closes: "22:00", days: "tue,wed,thu,fri,sat,sun" }),
    patchLine("settings", { maxPartySize: "60" }),
    { type: "text", content: "Filled your hours and largest party." },
  ];

  function spinValue(name: RegExp): string {
    return (screen.getByRole("spinbutton", { name }) as HTMLInputElement).value;
  }

  function lastRequestDraft(): Record<string, string> {
    const request = mockStream.mock.calls.at(-1)?.[0] as unknown as {
      body: { draft: Record<string, string> };
    };
    return request.body.draft;
  }

  it("on the hours step: fills the hours card and the settings, leaving unmentioned fields alone", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    replyWith(...CROSS_STEP_REPLY);
    renderPage();
    goToHoursStep();

    await say(SENTENCE);

    const chat = screen.getByRole("region", { name: "Setup assistant" });
    await waitFor(() => expect(filledList(chat)).toContain("Opens 17:00 · Closes 22:00"));
    // The sentence names no service, so the name stays as it was; the owner types one.
    const serviceName = screen.getByRole("textbox", { name: "Service name" }) as HTMLInputElement;
    expect(serviceName.value).toBe("");
    fireEvent.change(serviceName, { target: { value: "Dinner" } });
    fireEvent.click(screen.getByRole("button", { name: /^Next:/ }));
    expect(spinValue(/^Largest party/)).toBe("60");
    expect(spinValue(/^Default Reservation Duration/)).toBe("90");
    expect(spinValue(/^How far ahead/)).toBe("30");
    expect(mockStream).toHaveBeenCalledTimes(1);
    // The page checks the venue's slug 500ms after it is typed, so on a slow runner that call has
    // already happened and on a fast one it has not. Wait for it, then assert it is the only one:
    // the chat resolves no venue.
    await waitFor(() => expect(mockApiClient.venues.getBySlug).toHaveBeenCalledWith("bistro"), {
      timeout: 5000,
    });
    expect(mockApiClient.venues.getBySlug).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("on the settings step: fills the settings and the hours, keeping the service name", async () => {
    replyWith(...CROSS_STEP_REPLY);
    renderPage();
    goToSettingsStep();

    await say(SENTENCE);

    await waitFor(() => expect(spinValue(/^Largest party/)).toBe("60"));
    expect(spinValue(/^Default Reservation Duration/)).toBe("90");
    expect(spinValue(/^How far ahead/)).toBe("30");

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    replyWith();
    await say("anything else?");
    await waitFor(() => expect(mockStream).toHaveBeenCalledTimes(2));
    expect(lastRequestDraft()).toEqual({
      serviceName: "Dinner",
      opens: "17:00",
      closes: "22:00",
      lastSeating: expect.any(String),
      days: "tue,wed,thu,fri,sat,sun",
    });
  });
});

describe("onboarding steps say what they need (#13968)", () => {
  const SHARED = "Describe it in chat or fill in the form. Chat fills the form for you.";
  const primaries = () =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].filter((button) => {
      // The brand-colour preview draws a sample of the guest page's button, not an action.
      return /primary/.test(button.className) && !button.closest('[data-testid="theme-preview"]');
    });
  const stepHeading = () => screen.getByRole("heading", { level: 2 }).textContent;

  it("gives every step one level-2 heading, one primary action and a named Next", () => {
    renderPage();
    const steps = [
      { heading: "Let's give your venue a home on the platform", next: "Next: Location" },
      { heading: "Location & Time", next: "Next: Hours" },
      { heading: "Regular hours", next: "Next: Settings" },
      { heading: "Venue Settings", next: "Next: Floor plan" },
      { heading: "Floor Plan", next: "Next: Launch" },
    ];
    fireEvent.change(screen.getByLabelText("Venue Name"), { target: { value: "Bistro Lisboa" } });

    for (const [index, { heading, next }] of steps.entries()) {
      expect(stepHeading()).toBe(heading);
      expect(primaries().map((button) => button.textContent)).toEqual([next]);
      // Steps 2 to 5 have chat beside the form.
      expect(screen.queryByText(SHARED) !== null).toBe(index > 0);
      if (heading === "Location & Time") {
        fireEvent.change(screen.getByLabelText("Time zone"), {
          target: { value: "America/New_York" },
        });
        fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "USD" } });
      }
      if (heading === "Regular hours") {
        fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
        fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
      }
      if (heading === "Floor Plan") {
        fireEvent.click(screen.getByRole("radio", { name: /^Café — / }));
      }
      fireEvent.click(screen.getByRole("button", { name: next }));
    }

    expect(stepHeading()).toBe("Review and launch");
    expect(primaries().map((button) => button.textContent)).toEqual(["Launch Venue"]);
  });
});
