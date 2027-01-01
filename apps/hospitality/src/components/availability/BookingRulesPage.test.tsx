import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { VenueSettings } from "@mbe/types";
import type { VenueContextValue } from "../../contexts/venue-context-object.js";

// The page's chat reads the session; signed out, it renders no chat.
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null }),
}));

const mutateAsync = vi.fn();
vi.mock("../../hooks/useVenues.js", () => ({
  VENUES_QUERY_KEY: "venues",
  useUpdateVenue: () => ({ mutateAsync, isPending: false }),
}));
const venueContext = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("../../contexts/VenueContext.js", () => ({ useVenue: () => venueContext.value }));

import { BookingRulesPage } from "./BookingRulesPage.js";

function makeVenue(id: string, settings: VenueSettings | null) {
  return {
    id,
    venueGroupId: null,
    name: id === "venue-1" ? "The Oak Table" : "The Elm Room",
    slug: id === "venue-1" ? "the-oak-table" : "the-elm-room",
    ianaTimezone: "America/Los_Angeles",
    currencyCode: "USD",
    operatingHours: null,
    settings,
    createdAt: "",
    updatedAt: "",
  };
}

function setVenueContext(id: string, settings: VenueSettings | null) {
  const venue = makeVenue(id, settings);
  venueContext.value = {
    venues: [venue],
    selectedVenueId: id,
    selectedVenue: venue,
    setVenueId: vi.fn(),
    isLoading: false,
    venuesError: null,
    isMultiVenue: true,
    refetchVenues: vi.fn(),
  } satisfies VenueContextValue;
  return venue;
}

function renderPage(settings: VenueSettings | null) {
  const venue = setVenueContext("venue-1", settings);
  const onClose = vi.fn();
  const client = new QueryClient();
  client.setQueryData(["venues", { limit: 100 }], [venue]);
  const utils = render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <main>
          <BookingRulesPage onClose={onClose} />
        </main>
      </ToastProvider>
    </QueryClientProvider>
  );
  return { ...utils, client, onClose };
}

const daysAhead = () => screen.getByLabelText(/How far ahead guests can book/);
const notice = () => screen.getByLabelText(/Minimum notice/);
const largest = () => screen.getByLabelText(/Largest party online/);
const save = () => screen.getByRole("button", { name: "Save" });

describe("BookingRulesPage", () => {
  beforeEach(() => {
    mutateAsync.mockReset();
    mutateAsync.mockResolvedValue({ id: "venue-1" });
  });

  it("shows the stored rules, and what applies to one that is not set", () => {
    renderPage({ maxAdvanceBooking: 60, maxPartySize: 10 });
    expect(daysAhead()).toHaveValue(60);
    expect(notice()).toHaveValue(null);
    expect(notice()).toHaveAttribute("placeholder", "None");
    expect(largest()).toHaveValue(10);
    expect(save()).toBeDisabled();
  });

  it("says its changes are not listed in History", () => {
    renderPage(null);
    expect(screen.getByText("Changes here are not listed in History.")).toBeInTheDocument();
  });

  it("saves the changed rules with every other setting kept, and clearing one unsets it", async () => {
    const { onClose } = renderPage({
      maxAdvanceBooking: 60,
      maxPartySize: 10,
      profile: { website: "https://oak.example.com" },
    });
    fireEvent.change(daysAhead(), { target: { value: "" } });
    fireEvent.change(notice(), { target: { value: "2" } });
    fireEvent.click(save());
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({
      venueId: "venue-1",
      data: {
        settingsPatch: {
          maxAdvanceBooking: null,
          minAdvanceBooking: 2,
          maxPartySize: 10,
          defaultReservationDuration: null,
          pacingRules: null,
        },
      },
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findByText("Booking rules saved")).toBeInTheDocument();
    // Undo puts back the three values this save replaced: 60 days, no notice, parties up to 10.
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
    expect(mutateAsync.mock.calls[1]?.[0].data.settingsPatch).toEqual({
      maxAdvanceBooking: 60,
      minAdvanceBooking: null,
      maxPartySize: 10,
      defaultReservationDuration: null,
      pacingRules: null,
    });
  });

  it("says what is wrong with a value that cannot be saved, and keeps Save off", () => {
    renderPage(null);
    fireEvent.change(largest(), { target: { value: "0" } });
    expect(screen.getByText("Use a whole number from 1 to 100.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("keeps the drawer open with the reason when the save fails", async () => {
    mutateAsync.mockRejectedValueOnce(new Error("Network down"));
    const { onClose } = renderPage(null);
    fireEvent.change(daysAhead(), { target: { value: "14" } });
    fireEvent.click(save());
    expect(await screen.findByText("Couldn't save booking rules")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("sets and clears the kitchen pacing cap on the first pacing rule", async () => {
    renderPage({
      maxPartySize: 10,
      pacingRules: [{ maxCoversPerSlot: 20, timeWindowMinutes: 30 }],
    });
    const covers = screen.getByLabelText(/Most covers per window/);
    const windowMin = screen.getByLabelText(/Window \(minutes\)/);
    expect(covers).toHaveValue(20);
    expect(windowMin).toHaveValue(30);
    fireEvent.change(covers, { target: { value: "" } });
    fireEvent.change(windowMin, { target: { value: "" } });
    fireEvent.click(save());
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync.mock.calls[0]?.[0].data.settingsPatch).toEqual({
      maxAdvanceBooking: null,
      minAdvanceBooking: null,
      maxPartySize: 10,
      defaultReservationDuration: null,
      pacingRules: null,
    });
  });

  it("refuses a pacing window without a cap", () => {
    renderPage(null);
    fireEvent.change(screen.getByLabelText(/Window \(minutes\)/), { target: { value: "30" } });
    expect(screen.getByText("Set a cap to use a window.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("renders the Deposits & No-Show Protection policy card without colliding with Cancel button accessible names (#12868)", () => {
    renderPage(null);
    expect(
      screen.getByRole("heading", { name: /deposits & no-show protection/i })
    ).toBeInTheDocument();
    // Playwright's non-exact getByRole('button', { name: 'Cancel' }) must resolve uniquely to the page's Cancel button.
    expect(screen.getAllByRole("button", { name: /cancel/i })).toHaveLength(1);
  });

  it("asks before leaving with an unsaved contact change (#15396)", () => {
    const { onClose } = renderPage({});
    fireEvent.click(screen.getByRole("switch", { name: "Require a phone number" }));
    expect(save()).toBeDisabled();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("drops an unsaved contact change when the selected venue changes (#15396)", () => {
    const { rerender, client } = renderPage({});
    const phone = () => screen.getByRole("switch", { name: "Require a phone number" });
    fireEvent.click(phone());
    setVenueContext("venue-2", {});
    rerender(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <main>
            <BookingRulesPage onClose={vi.fn()} />
          </main>
        </ToastProvider>
      </QueryClientProvider>
    );
    expect(phone()).not.toBeChecked();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  });

  it("re-seeds the form when the selected venue changes", () => {
    const { rerender, client, onClose } = renderPage({ maxAdvanceBooking: 60, maxPartySize: 10 });
    expect(daysAhead()).toHaveValue(60);
    expect(largest()).toHaveValue(10);

    fireEvent.change(daysAhead(), { target: { value: "45" } });
    const venue2 = setVenueContext("venue-2", { maxAdvanceBooking: 14, maxPartySize: 6 });
    client.setQueryData(["venues", { limit: 100 }], [venue2]);
    rerender(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <main>
            <BookingRulesPage onClose={onClose} />
          </main>
        </ToastProvider>
      </QueryClientProvider>
    );

    expect(daysAhead()).toHaveValue(14);
    expect(largest()).toHaveValue(6);
    expect(save()).toBeDisabled();
  });

  it("ignores synchronous double-click while saving booking rules", async () => {
    const rejectors: Array<(reason?: unknown) => void> = [];
    mutateAsync.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectors.push(reject);
        })
    );
    renderPage(null);
    fireEvent.change(daysAhead(), { target: { value: "14" } });
    const btn = save();
    act(() => {
      btn.click();
      btn.click();
    });

    expect(mutateAsync).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectors[0]!(new Error("Network down"));
    });
    expect(await screen.findByText("Couldn't save booking rules")).toBeInTheDocument();

    fireEvent.click(save());
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
  });
});
