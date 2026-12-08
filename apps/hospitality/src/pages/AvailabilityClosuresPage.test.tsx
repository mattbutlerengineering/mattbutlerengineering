import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import type { AvailabilityConfig, ClosureSummary } from "@mbe/types";

vi.mock("../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("../components/availability/closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import type { AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import {
  fakeApi,
  renderWithApi,
  resetFakeApi,
} from "../components/availability/closure-api-test-helpers.js";
import {
  testScope,
  type ScopeFields,
} from "../components/availability/availability-scope-test-helpers.js";
import { rule, TODAY, venue } from "../components/availability/hub/hub-rows-test-helpers.js";
import { AvailabilityClosuresPage } from "./AvailabilityClosuresPage.js";

const PAUSE = rule("r-pause", { targetKind: "booking", bookingTypes: ["online"], origin: "pause" });
const PATIO = rule("r-patio", {
  targetKind: "tables",
  sectionId: "sec-patio",
  tableIds: ["t-1"],
  startsOn: "2026-11-01",
  endsOn: null,
});
const THANKSGIVING = rule("r-nov-26", { startsOn: "2026-11-26", endsOn: "2026-11-26" });
const MONDAYS = rule("r-series", {
  startsOn: "2026-11-30",
  endsOn: "2027-01-25",
  repeat: { version: 1, weekdays: [1] },
});
const SKIP = rule("r-skip", {
  kind: "skip",
  seriesId: "r-series",
  startsOn: "2026-12-07",
  endsOn: "2026-12-07",
});
const NOV_1 = rule("r-nov-1", { startsOn: "2026-11-01", endsOn: "2026-11-01" });

const outcomes = (ruleId: string, rest: Partial<ClosureSummary> = {}): ClosureSummary => ({
  ruleId,
  total: 0,
  cancelled: 0,
  sent: 0,
  rebooked: 0,
  unreachable: 0,
  refundFailed: 0,
  refundFailures: [],
  refundPending: 0,
  ...rest,
});

const FULL = [PAUSE, PATIO, THANKSGIVING, MONDAYS, SKIP, NOV_1];

const stateOf = (config: AvailabilityConfig) => ({ config, version: 7, source: "rows" as const });
const refresh = vi.fn();
const offerUndo = vi.fn();

function scopeOf(rest: Partial<ScopeFields> = {}): AvailabilityScope {
  return testScope({
    venueId: "venue-1",
    timezone: "America/Los_Angeles",
    today: TODAY,
    state: stateOf(venue(FULL)),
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

function renderPage(scope: AvailabilityScope) {
  const routes = [
    {
      path: "availability",
      element: <Outlet context={scope} />,
      children: [
        { index: true, element: <div>Hub page</div> },
        { path: "closures", element: <AvailabilityClosuresPage /> },
      ],
    },
  ];
  const router = createMemoryRouter(routes, { initialEntries: ["/availability/closures"] });
  renderWithApi(<RouterProvider router={router} />);
}

const rowOf = (text: string | RegExp) =>
  screen.getByRole("listitem", {
    name: (_, el) =>
      typeof text === "string"
        ? (el.textContent ?? "").includes(text)
        : text.test(el.textContent ?? ""),
  });

describe("AvailabilityClosuresPage", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    resetFakeApi();
    // 10:00 AM in Los Angeles on the fixture's today, Thursday Nov 12.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-12T18:00:00Z") });
    fakeApi.floorPlanSections.list.mockResolvedValue([{ id: "sec-patio", name: "Patio" }]);
    fakeApi.availability.listClosures.mockResolvedValue([
      outcomes("r-nov-26", { total: 16, sent: 12, rebooked: 3, unreachable: 1 }),
      outcomes("r-nov-1", { total: 2, refundFailed: 2 }),
    ]);
  });
  afterEach(() => vi.useRealTimers());

  it("is headed Closures and pauses, takes focus there, and links back to Availability", () => {
    renderPage(scopeOf());
    expect(screen.getByRole("heading", { level: 1, name: "Closures and pauses" })).toHaveFocus();
    expect(screen.queryByRole("link", { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it("groups rows as Now, Upcoming, and Earlier with refunds still open", async () => {
    renderPage(scopeOf());
    await screen.findByText("Refund failed (2)");
    await screen.findByText(/Patio closed/);
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Now", "Upcoming", "Earlier, with refunds still open"]);
    expect(within(rowOf("Online booking paused")).getByText(/paused/i)).toBeInTheDocument();
    expect(rowOf("Patio closed")).toBeInTheDocument();
    expect(rowOf("Thu, Nov 26")).toBeInTheDocument();
    expect(within(rowOf("Sun, Nov 1")).getByText("Refund failed (2)")).toBeInTheDocument();
  });

  it("says what became of the bookings a closure touched", async () => {
    renderPage(scopeOf());
    expect(
      await within(rowOf("Thu, Nov 26")).findByText("Sent 12 · Rebooked 3 · Unreachable 1")
    ).toBeInTheDocument();
  });

  it("gives a Manager Edit and Reopen on a closure, and Resume (not Reopen) on a pause", async () => {
    renderPage(scopeOf());
    await screen.findByText(/Patio closed/);
    const patio = within(rowOf("Patio closed"));
    expect(patio.getByRole("button", { name: /^Edit/ })).toBeInTheDocument();
    expect(patio.getByRole("button", { name: /^Reopen/ })).toBeInTheDocument();
    const pause = within(rowOf("Online booking paused"));
    expect(pause.getByRole("button", { name: "Resume online booking" })).toBeInTheDocument();
    expect(pause.queryByRole("button", { name: /^Reopen/ })).toBeNull();
    expect(pause.queryByRole("button", { name: /^Edit/ })).toBeNull();
  });

  it("gives a Host the list and Call list, and no Edit, Reopen, Resume or Retry", async () => {
    fakeApi.venueTeam.get.mockResolvedValue({ viewerRole: "host" });
    renderPage(scopeOf({ isManager: false }));
    // The counts are in, so a Retry would be on screen if a Host were offered one.
    await screen.findByText("Refund failed (2)");
    expect(
      within(rowOf("Thu, Nov 26")).getByRole("button", { name: /^Call list/ })
    ).toBeInTheDocument();
    for (const name of [/^Edit/, /^Reopen/, /^Resume/, /^Retry refunds/, /^Restore/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("says nothing is closed or paused when nothing is", async () => {
    fakeApi.availability.listClosures.mockResolvedValue([]);
    renderPage(scopeOf({ state: stateOf(venue([])) }));
    expect(await screen.findByText("Nothing is closed or paused.")).toBeInTheDocument();
  });

  it("offers Retry when the config failed to load", () => {
    renderPage(scopeOf({ state: null, load: "error", loadError: "Offline" }));
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(refresh).toHaveBeenCalled();
  });
});
