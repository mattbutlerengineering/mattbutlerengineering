import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import type { AvailabilityConfig } from "@mbe/types";

const auth = { isAuthenticated: true, accessToken: "tok", user: { id: "auth0|me" } };
vi.mock("@mbe/auth/react", () => ({ useAuth: () => auth }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn() }));
const streamNDJSON = vi.hoisted(() => vi.fn());
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (request: unknown) => streamNDJSON(request),
}));
const save = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useAvailability.js", () => ({
  useSaveAvailabilityConfig: () => ({ mutateAsync: save, isPending: false }),
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../hooks/useAvailabilityPreview.js", () => ({
  useAvailabilityPreview: () => ({ result: null, isFetching: false, error: null, retry: () => {} }),
}));
vi.mock("../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

import type { AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import {
  testScope,
  type ScopeFields,
} from "../components/availability/availability-scope-test-helpers.js";
import { fixtureConfig } from "../components/availability/resolved-day-fixtures.js";
import { AvailabilitySeasonalEditorPage } from "./AvailabilitySeasonalEditorPage.js";

const TODAY = "2026-10-25";

/** The regular week (Fridays) plus Weeknight (Mon-Thu), which also runs Dinner. */
function twoSchedules(): AvailabilityConfig {
  const base = fixtureConfig();
  // Weeknight runs both services, as the e2e's does: the regular week's rows, copied.
  const copies = base.scheduleServices.map((s) => ({ ...s, id: `${s.id}-wk`, scheduleId: "wk" }));
  return {
    ...base,
    schedules: [
      ...base.schedules,
      { id: "wk", name: "Weeknight", kind: "alternate", isRegular: false },
    ],
    scheduleServices: [...base.scheduleServices, ...copies],
    assignments: [
      ...base.assignments,
      { id: "as-wk", scheduleId: "wk", weekdays: [1, 2, 3, 4], precedence: 1 },
    ],
  };
}

/** A regular week open daily: Dinner every day, Brunch (on days of its own) at weekends. */
function weekendBrunch(): AvailabilityConfig {
  const base = fixtureConfig();
  return {
    ...base,
    venueServices: base.venueServices.map((s) =>
      s.id === "vs-lunch" ? { ...s, name: "Brunch" } : s
    ),
    scheduleServices: base.scheduleServices.map((s) =>
      s.venueServiceId === "vs-lunch" ? { ...s, weekdays: [0, 6] } : s
    ),
    assignments: base.assignments.map((a) => ({ ...a, weekdays: [0, 1, 2, 3, 4, 5, 6] })),
  };
}

const refresh = vi.fn();
const offerUndo = vi.fn();

function scopeOf(rest: Partial<ScopeFields> = {}): AvailabilityScope {
  return testScope({
    venueId: "venue-1",
    timezone: "America/Los_Angeles",
    today: TODAY,
    state: { config: twoSchedules(), version: 7, source: "rows" },
    load: "ready",
    loadError: null,
    isManager: true,
    rolePending: false,
    refresh,
    offerUndo,
    openClose: vi.fn(),
    openPause: vi.fn(),
    ...rest,
  });
}

/** What the layout does: hands its children the scope. */
function ScopeOutlet({ initial }: { readonly initial: AvailabilityScope }) {
  return <Outlet context={initial} />;
}

function renderPage(entry: string, scope: AvailabilityScope = scopeOf()) {
  const routes = [
    {
      path: "availability",
      element: <ScopeOutlet initial={scope} />,
      children: [
        { index: true, element: <div>Hub page</div> },
        { path: "seasonal", element: <div>Seasonal list</div> },
        { path: "seasonal/new", element: <AvailabilitySeasonalEditorPage /> },
        { path: "seasonal/:scheduleId", element: <AvailabilitySeasonalEditorPage /> },
      ],
    },
  ];
  const router = createMemoryRouter(routes, { initialEntries: [entry] });
  render(
    <main>
      <RouterProvider router={router} />
    </main>
  );
  return router;
}

const nameField = () => screen.getByRole("textbox", { name: /Seasonal hours name/ });
const toggle = () => screen.getByRole("button", { name: /fill with chat/i });

async function sendToChat(text: string) {
  const before = streamNDJSON.mock.calls.length;
  fireEvent.change(screen.getByRole("textbox", { name: "Chat input" }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(streamNDJSON.mock.calls.length).toBe(before + 1));
}

function streamPatch(data: Record<string, string>) {
  streamNDJSON.mockImplementation(async function* () {
    yield { type: "form_patch", patch: { form: "seasonalHours", data } };
    yield { type: "text", content: "Done." };
  });
}

describe("AvailabilitySeasonalEditorPage chat", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    auth.isAuthenticated = true;
    streamPatch({});
  });

  it("fills the name and dates of a new schedule and leaves Save as the only write", async () => {
    streamPatch({ name: "Summer 27", startsOn: "2027-06-01", endsOn: "2027-08-31" });
    renderPage("/availability/seasonal/new");
    fireEvent.click(toggle());
    await sendToChat("summer hours june 1 to aug 31");

    // Starting also moves the days the services show (they follow the regular week from then on),
    // so the chat's summary counts the services too.
    expect(await screen.findByTestId("form-chat-summary")).toHaveTextContent(/Filled \d+ fields/);
    expect(nameField()).toHaveValue("Summer 27");
    expect(screen.getByRole("group", { name: "Starting, filled from chat" })).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("sends the venue's time zone, so a weekday name has a today to count from (#11386)", async () => {
    renderPage("/availability/seasonal/new");
    fireEvent.click(toggle());
    await sendToChat("from next Friday");
    expect(streamNDJSON.mock.calls[0]?.[0].body).toMatchObject({
      form: "seasonalHours",
      timeZone: "America/Los_Angeles",
    });
  });

  const DINNER_WEEKEND = { service: "Dinner", days: "fri,sat" };
  const SEASON = { name: "Summer 27", startsOn: "2027-06-01", endsOn: "2027-08-31" };

  it.each([
    ["one turn", [{ ...SEASON, ...DINNER_WEEKEND }]],
    ["days first, then the dates", [DINNER_WEEKEND, SEASON]],
  ])("saves a service the chat did not name on its own days (%s)", async (_label, turns) => {
    save.mockResolvedValue({ version: 8, changeId: "chg" });
    renderPage(
      "/availability/seasonal/new",
      scopeOf({ state: { config: weekendBrunch(), version: 7, source: "rows" } })
    );
    fireEvent.click(toggle());
    for (const [index, data] of turns.entries()) {
      streamPatch(data);
      await sendToChat(`turn ${index}`);
      await waitFor(() => expect(screen.getAllByText("Done.")).toHaveLength(index + 1));
    }
    await waitFor(() => expect(nameField()).toHaveValue("Summer 27"));
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const rows: Array<{ venueServiceId: string; weekdays: number[] }> =
      save.mock.calls[0]![0].body.changes.upsert.scheduleServices;
    const daysOf = (id: string) =>
      [...(rows.find((r) => r.venueServiceId === id)?.weekdays ?? [])].sort();
    expect({ brunch: daysOf("vs-lunch"), dinner: daysOf("vs-dinner") }).toEqual({
      brunch: [0, 6],
      dinner: [5, 6],
    });
  });

  it("refuses an end before the start and changes nothing", async () => {
    streamPatch({ startsOn: "2027-08-31", endsOn: "2027-06-01" });
    renderPage("/availability/seasonal/new");
    fireEvent.click(toggle());
    await sendToChat("backwards");
    expect(await screen.findByText(/That doesn't fit this form/)).toBeInTheDocument();
    expect(nameField()).toHaveValue("");
  });

  it("refuses dates on an existing schedule, whose dates the editor does not offer", async () => {
    streamPatch({ endsOn: "2027-08-31" });
    renderPage("/availability/seasonal/wk");
    fireEvent.click(toggle());
    await sendToChat("end it in august");
    expect(await screen.findByText(/can't be changed here/)).toBeInTheDocument();
  });

  it("shows no chat when signed out", () => {
    auth.isAuthenticated = false;
    renderPage("/availability/seasonal/new");
    expect(screen.queryByRole("button", { name: /fill with chat/i })).not.toBeInTheDocument();
  });
});
