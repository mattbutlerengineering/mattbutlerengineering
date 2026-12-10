import { useSyncExternalStore } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import type { AvailabilityConfig, AvailabilityConfigState } from "@mbe/types";

const auth = { isAuthenticated: true, accessToken: "tok", user: { id: "auth0|me" } };
vi.mock("@mbe/auth/react", () => ({ useAuth: () => auth }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn(), reportApiError: vi.fn() }));
const streamNDJSON = vi.hoisted(() => vi.fn());
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (request: unknown) => streamNDJSON(request),
}));
const save = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => refresh }));
vi.mock("../hooks/useAvailability.js", () => ({
  useSaveAvailabilityConfig: () => ({ mutateAsync: save, isPending: false }),
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));
vi.mock("../hooks/useTables.js", () => ({
  useTables: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
}));
vi.mock("../hooks/useAvailabilityPreview.js", () => ({
  useAvailabilityPreview: () => ({ result: null, isFetching: false, error: null, retry: () => {} }),
}));
import type * as Rialto from "@mattbutlerengineering/rialto";
vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<typeof Rialto>()),
  useToast: () => ({ toast: vi.fn(), dismiss: vi.fn() }),
  DatePicker: (props: { label: string; value: string | null; onChange: (v: string) => void }) => (
    <input
      aria-label={props.label}
      value={props.value ?? ""}
      onChange={(e) => props.onChange(e.target.value)}
    />
  ),
}));

import type { ChatStreamRequest } from "@mattbutlerengineering/rialto";
import { takeHubReturnRow } from "../components/availability/hub-return-focus.js";
import { demoDraft } from "../components/availability/quick-setup-demo.fixture.js";
import { draftToConfig } from "../components/availability/quick-setup-draft.js";
import type { AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import {
  testScope,
  type ScopeFields,
} from "../components/availability/availability-scope-test-helpers.js";
import { AvailabilityHoursPage } from "./AvailabilityHoursPage.js";

const TODAY = "2026-10-25"; // a Sunday

function demoConfig(): AvailabilityConfig {
  let n = 0;
  return draftToConfig(demoDraft(), () => `demo-${++n}`);
}

const stateOf = (config: AvailabilityConfig, version = 7): AvailabilityConfigState => ({
  config,
  version,
  source: "rows",
});

const offerUndo = vi.fn();

function scopeOf(rest: Partial<ScopeFields> = {}): AvailabilityScope {
  return testScope({
    venueId: "venue-1",
    timezone: "America/Los_Angeles",
    today: TODAY,
    state: stateOf(demoConfig()),
    load: "ready",
    loadError: null,
    isManager: true,
    rolePending: false,
    refresh: vi.fn(),
    offerUndo,
    openClose: vi.fn(),
    openPause: vi.fn(),
    ...rest,
  });
}

type Entry = string | { pathname: string; search?: string; state?: unknown };

function renderPage(scope: AvailabilityScope, entry: Entry = "/availability/hours") {
  // The layout's scope, as a store the test can move (a refetch landing).
  const store = { scope, listeners: new Set<() => void>() };
  const Layout = () => {
    const current = useSyncExternalStore(
      (listener) => {
        store.listeners.add(listener);
        return () => store.listeners.delete(listener);
      },
      () => store.scope
    );
    return <Outlet context={current} />;
  };
  const routes = [
    { path: "setup", element: <div>Venue Setup page</div> },
    {
      path: "availability",
      element: <Layout />,
      children: [
        { index: true, element: <div>Hub page</div> },
        { path: "hours", element: <AvailabilityHoursPage /> },
      ],
    },
  ];
  const router = createMemoryRouter(routes, {
    initialEntries: ["/availability", entry],
    initialIndex: 1,
  });
  render(
    <main>
      <RouterProvider router={router} />
    </main>
  );
  const update = (next: Partial<ScopeFields>) => {
    store.scope = testScope({ ...store.scope, ...next });
    store.listeners.forEach((listener) => listener());
  };
  return { router, update };
}

const toggle = () => screen.getByRole("button", { name: /fill with chat/i });
const saveBar = () => screen.getByTestId("editor-save-bar");

async function sendToChat(text: string) {
  const before = streamNDJSON.mock.calls.length;
  fireEvent.change(screen.getByRole("textbox", { name: "Chat input" }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(streamNDJSON.mock.calls.length).toBe(before + 1));
}

function streamPatch(data: Record<string, string>) {
  streamNDJSON.mockImplementation(async function* (_request: ChatStreamRequest) {
    yield { type: "form_patch", patch: { form: "regularHours", data } };
    yield { type: "text", content: "Done." };
  });
}

describe("AvailabilityHoursPage chat", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    auth.isAuthenticated = true;
    takeHubReturnRow();
    streamPatch({});
  });
  afterEach(() => {
    takeHubReturnRow();
  });

  it("shows no chat when signed out", () => {
    auth.isAuthenticated = false;
    renderPage(scopeOf());
    expect(screen.queryByRole("button", { name: /fill with chat/i })).not.toBeInTheDocument();
  });

  it("fills the named service, marks the week, and leaves Save as the only write", async () => {
    streamPatch({ service: "Lunch", closes: "15:30" });
    renderPage(scopeOf());
    fireEvent.click(toggle());
    await sendToChat("lunch closes at 3:30");

    expect(await screen.findByText("Filled 1 field")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Services, filled from chat" })).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    expect(within(saveBar()).getByRole("button", { name: /^Save/ })).toBeEnabled();
  });

  it("sends the services as they are after the patch, so the next turn sees them", async () => {
    streamPatch({ service: "Lunch", closes: "15:30" });
    renderPage(scopeOf());
    fireEvent.click(toggle());
    await sendToChat("lunch closes at 3:30");
    await screen.findByText("Filled 1 field");
    streamPatch({});
    await sendToChat("what now");
    const body = JSON.stringify(streamNDJSON.mock.calls[1]![0]);
    expect(body).toContain('"form":"regularHours"');
    expect(body).toContain("Lunch 11:30-15:30");
  });

  it("refuses a patch that names no service when there are several, and changes nothing", async () => {
    streamPatch({ closes: "23:30" });
    renderPage(scopeOf());
    fireEvent.click(toggle());
    await sendToChat("close at 11:30");
    expect(await screen.findByText(/Say which service/)).toBeInTheDocument();
    expect(screen.queryByText("Filled 1 field")).not.toBeInTheDocument();
  });

  it("refuses a time the form would not take", async () => {
    streamPatch({ service: "Lunch", opens: "5pm" });
    renderPage(scopeOf());
    fireEvent.click(toggle());
    await sendToChat("lunch opens at 5pm");
    expect(await screen.findByText(/That doesn't fit this form/)).toBeInTheDocument();
  });
});
