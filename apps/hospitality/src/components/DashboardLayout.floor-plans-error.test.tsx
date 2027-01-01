/**
 * #11236: a failed floor-plans fetch must not read as "still loading". With
 * cached data the app stays mounted; with none it says so and offers Retry.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Routes, Route } from "react-router";
import type { ReactNode } from "react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { DashboardLayout } from "./DashboardLayout.js";

const list = vi.fn();
const api = { floorPlans: { list } };
const venue = {
  id: "v1",
  name: "Test Venue",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: { monday: { open: "09:00", close: "22:00" } },
};

vi.mock("../hooks/useApiClient.js", () => ({ useApiClient: () => api }));
const venue2 = { ...venue, id: "v2", name: "Other Venue" };
let venuesList = [venue];
vi.mock("../contexts/VenueContext.js", () => ({
  VenueProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useVenue: () => ({
    venues: venuesList,
    setVenueId: vi.fn(),
    selectedVenueId: "v1",
    selectedVenue: venue,
    isLoading: false,
    venuesError: null,
    refetchVenues: vi.fn(),
  }),
}));
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ signIn: vi.fn(), signOut: vi.fn(), accessToken: "t" }),
  useAccessToken: () => ({ accessToken: "t", refreshError: null }),
}));
vi.mock("../hooks/useSSESync.js", () => ({
  SSESyncProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useSSESync: () => ({ reconnect: vi.fn() }),
}));
vi.mock("../providers/VenueTheme.js", () => ({
  VenueThemeProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../hooks/useArrivalAlerts.js", () => ({ useArrivalAlerts: vi.fn() }));
vi.mock("../hooks/useIsAdmin.js", () => ({ useIsAdmin: () => false }));
vi.mock("../hooks/useTables.js", () => ({
  TABLES_QUERY_KEY: "tables",
  useTables: () => ({ data: undefined }),
  useUpdateTableStatus: () => ({ mutateAsync: vi.fn() }),
  useStepTableStatusBack: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../hooks/useRefreshingChatStream.js", () => ({
  useRefreshingChatStream: () => vi.fn(),
}));
vi.mock("../hooks/useChatHistory.js", () => ({
  useChatHistoryPanel: () => ({
    history: {
      conversations: [],
      onOpen: vi.fn(),
      onNew: vi.fn(),
      onDelete: vi.fn(),
    },
    sessionRevision: 0,
    skipAutoLoad: false,
  }),
}));
vi.mock("../hooks/use-command-palette.js", () => ({
  useCommandPalette: () => ({ open: false, setOpen: vi.fn(), items: [] }),
}));
vi.mock("./DashboardSidebar.js", () => ({ DashboardSidebar: () => null }));
vi.mock("./FeedbackControl.js", () => ({ FeedbackControl: () => null }));
vi.mock("./SystemHealthBadge.js", () => ({ SystemHealthBadge: () => null }));
vi.mock("./availability/OnlinePausedPill.js", () => ({ OnlinePausedPill: () => null }));

const FLOOR_PLANS = { data: [{ id: "fp-1", tables: [{ id: "table-1" }] }] };

function renderLayout() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/waitlist"]}>
          <Routes>
            <Route path="/" element={<DashboardLayout />}>
              <Route path="waitlist" element={<input aria-label="Guest name" />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
  return client;
}

beforeEach(() => {
  list.mockReset();
  venuesList = [venue];
});

describe("DashboardLayout when the floor-plans fetch fails", () => {
  it("shows an error with Retry on a failed first load, and Retry recovers", async () => {
    list.mockRejectedValueOnce(new Error("GET /floor-plans failed: 500"));
    list.mockResolvedValue(FLOOR_PLANS);
    renderLayout();

    expect(await screen.findByRole("alert")).toHaveTextContent("Floor plans not loaded.");
    expect(screen.queryByTestId("dashboard-layout")).not.toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Sign Out" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByTestId("dashboard-layout")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lets a multi-venue user pick another venue from the error state (#11245)", async () => {
    venuesList = [venue, venue2];
    list.mockRejectedValue(new Error("GET /floor-plans failed: 500"));
    renderLayout();

    expect(await screen.findByRole("alert")).toHaveTextContent("Floor plans not loaded.");
    expect(screen.getByRole("button", { name: /Test Venue/ })).toBeInTheDocument();
  });

  it("keeps the app and typed input mounted when a refetch fails over cached data", async () => {
    list.mockResolvedValueOnce(FLOOR_PLANS);
    list.mockRejectedValue(new Error("GET /floor-plans failed: 500"));
    const client = renderLayout();
    await userEvent.type(await screen.findByLabelText("Guest name"), "Ada");

    await act(() => client.refetchQueries({ queryKey: ["floorPlans"] }));
    await waitFor(() => expect(client.getQueryCache().findAll()[0]?.state.status).toBe("error"));

    expect(screen.getByTestId("dashboard-layout")).toBeInTheDocument();
    expect(screen.getByLabelText("Guest name")).toHaveValue("Ada");
  });
});
