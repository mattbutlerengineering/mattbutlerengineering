import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { ChatStreamRequest } from "@mattbutlerengineering/rialto";
import type { VenueSettings } from "@mbe/types";
import type { VenueContextValue } from "../../contexts/venue-context-object.js";

const auth = { isAuthenticated: true, accessToken: "tok" };
vi.mock("@mbe/auth/react", () => ({ useAuth: () => auth }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn(), reportApiError: vi.fn() }));

const streamNDJSON = vi.fn<(request: ChatStreamRequest) => AsyncIterable<unknown>>();
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (request: ChatStreamRequest) => streamNDJSON(request),
}));

const mutateAsync = vi.fn();
vi.mock("../../hooks/useVenues.js", () => ({
  VENUES_QUERY_KEY: "venues",
  useUpdateVenue: () => ({ mutateAsync, isPending: false }),
}));
const venueContext = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("../../contexts/VenueContext.js", () => ({ useVenue: () => venueContext.value }));

window.HTMLElement.prototype.scrollIntoView = vi.fn();

import { BookingRulesPage } from "./BookingRulesPage.js";

function renderPage(settings: VenueSettings | null = { maxAdvanceBooking: 30 }) {
  const venue = {
    id: "venue-1",
    venueGroupId: null,
    name: "The Oak Table",
    slug: "the-oak-table",
    ianaTimezone: "America/Los_Angeles",
    currencyCode: "USD",
    operatingHours: null,
    settings,
    createdAt: "",
    updatedAt: "",
  };
  venueContext.value = {
    venues: [venue],
    selectedVenueId: "venue-1",
    selectedVenue: venue,
    setVenueId: vi.fn(),
    isLoading: false,
    venuesError: null,
    isMultiVenue: false,
    refetchVenues: vi.fn(),
  } satisfies VenueContextValue;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <main>
          <BookingRulesPage onClose={vi.fn()} />
        </main>
      </ToastProvider>
    </QueryClientProvider>
  );
}

const toggle = () => screen.getByRole("button", { name: /fill with chat/i });
const daysAhead = () => screen.getByRole("spinbutton", { name: /How far ahead guests can book/ });
const notice = () => screen.getByRole("spinbutton", { name: /Minimum notice/ });

async function sendToChat(text: string) {
  const before = streamNDJSON.mock.calls.length;
  fireEvent.change(screen.getByRole("textbox", { name: "Chat input" }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(streamNDJSON.mock.calls.length).toBe(before + 1));
}

function streamPatch(data: Record<string, string>, text = "Done.") {
  streamNDJSON.mockImplementation(async function* () {
    yield { type: "form_patch", patch: { form: "bookingRules", data } };
    yield { type: "text", content: text };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.isAuthenticated = true;
  streamPatch({});
});

describe("BookingRulesPage with the chat off", () => {
  it("renders no chat panel until the toggle is pressed", () => {
    renderPage();
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
    fireEvent.click(toggle());
    expect(screen.getByRole("textbox", { name: "Chat input" })).toBeInTheDocument();
  });

  it("shows no Fill with chat button when signed out", () => {
    auth.isAuthenticated = false;
    renderPage();
    expect(screen.queryByRole("button", { name: /fill with chat/i })).toBeNull();
  });
});

describe("BookingRulesPage with the chat on", () => {
  it("fills the field the staff member named, marks it, and keeps Save as the only write", async () => {
    streamPatch({ noticeHours: "2" });
    renderPage();
    fireEvent.click(toggle());
    await sendToChat("two hours notice");

    expect(await screen.findByText("Filled 1 field")).toBeInTheDocument();
    expect(notice()).toHaveValue(2);
    expect(daysAhead()).toHaveValue(30);
    expect(screen.getByRole("group", { name: /filled from chat/i })).toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("fills the booking length and saves it (#15398)", async () => {
    streamPatch({ bookingLength: "60" });
    renderPage({ defaultReservationDuration: 90 });
    const length = () => screen.getByRole("spinbutton", { name: /Booking length/ });
    expect(length()).toHaveValue(90);
    fireEvent.click(toggle());
    await sendToChat("an hour per booking");
    await waitFor(() => expect(length()).toHaveValue(60));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        data: { settingsPatch: expect.objectContaining({ defaultReservationDuration: 60 }) },
      })
    );
  });

  it("clears a rule when the patch sets an empty string", async () => {
    streamPatch({ daysAhead: "" });
    renderPage();
    fireEvent.click(toggle());
    await sendToChat("no limit on how far ahead");
    await waitFor(() => expect(daysAhead()).toHaveValue(null));
  });

  it("refuses a patch the page would flag and leaves the form as it was", async () => {
    streamPatch({ daysAhead: "900" });
    renderPage();
    fireEvent.click(toggle());
    await sendToChat("book 900 days ahead");

    expect(await screen.findByText(/That doesn't fit this form/)).toBeInTheDocument();
    expect(daysAhead()).toHaveValue(30);
    expect(screen.queryByText("Filled 1 field")).toBeNull();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("sends the form and its current values, including a hand edit made after opening", async () => {
    renderPage();
    fireEvent.click(toggle());
    fireEvent.change(notice(), { target: { value: "3" } });
    await sendToChat("what is set");
    const body = JSON.stringify(streamNDJSON.mock.calls[0]![0]);
    expect(streamNDJSON.mock.calls[0]![0].url).toBe("/api/gen/form-fill");
    expect(body).toContain('"form":"bookingRules"');
    expect(body).toContain('"noticeHours":"3"');
    expect(body).toContain('"daysAhead":"30"');
  });
});
