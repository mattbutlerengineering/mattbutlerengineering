import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState } from "@mbe/types";

const auth = { isAuthenticated: true, accessToken: "tok" };
vi.mock("@mbe/auth/react", () => ({ useAuth: () => auth }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn() }));

const streamNDJSON = vi.hoisted(() => vi.fn());
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (request: unknown) => streamNDJSON(request),
}));

const preview = vi.hoisted(() => vi.fn());
const create = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useClosures.js", () => ({
  useClosureNoticePreview: () => ({
    data: undefined,
    isLoading: true,
    error: null,
    refetch: vi.fn(),
  }),
  usePreviewClosureImpacts: () => ({ mutateAsync: preview, isPending: false }),
  useCreateClosures: () => ({ mutateAsync: create, isPending: false }),
}));
vi.mock("../../hooks/useAvailability.js", () => ({
  useSaveAvailabilityConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("../../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

import { AddSpecialDatesSheet } from "./AddSpecialDatesSheet.js";
import { fixtureConfig } from "./resolved-day-fixtures.js";

function renderSheet() {
  render(
    <ToastProvider>
      <main>
        <AddSpecialDatesSheet
          venueId="venue-1"
          state={{ config: fixtureConfig(), version: 7, source: "rows" } as AvailabilityConfigState}
          timezone="America/Los_Angeles"
          today="2026-12-01"
          onStale={vi.fn()}
          onClose={vi.fn()}
          onEditDay={vi.fn()}
        />
      </main>
    </ToastProvider>
  );
}

const toggle = () => screen.getByRole("button", { name: /fill with chat/i });
const dateFields = () => screen.getAllByLabelText("Date");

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
    yield { type: "form_patch", patch: { form: "specialDates", data } };
    yield { type: "text", content: "Done." };
  });
}

describe("AddSpecialDatesSheet chat", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    auth.isAuthenticated = true;
    streamPatch({});
  });

  it("shows no chat when signed out", () => {
    auth.isAuthenticated = false;
    renderSheet();
    expect(screen.queryByRole("button", { name: /fill with chat/i })).not.toBeInTheDocument();
  });

  it("fills one Closed row per date and a shared message, and saves nothing", async () => {
    streamPatch({ dates: "2026-12-24,2026-12-25", message: "Closed for the holiday" });
    renderSheet();
    fireEvent.click(toggle());
    await sendToChat("close Dec 24 and 25 for the holiday");

    await waitFor(() => expect(dateFields()).toHaveLength(2));
    expect(screen.getByDisplayValue("Closed for the holiday")).toBeInTheDocument();
    expect(await screen.findByTestId("form-chat-summary")).toHaveTextContent(/Filled \d+ fields/);
    expect(preview).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("sends the venue's time zone, so a weekday name has a today to count from (#11386)", async () => {
    renderSheet();
    fireEvent.click(toggle());
    await sendToChat("close next Friday");
    expect(streamNDJSON.mock.calls[0]?.[0].body).toMatchObject({
      form: "specialDates",
      timeZone: "America/Los_Angeles",
    });
  });

  it("refuses a date in the past and leaves the rows as they were", async () => {
    streamPatch({ dates: "2026-11-30" });
    renderSheet();
    fireEvent.click(toggle());
    await sendToChat("close yesterday");
    expect(await screen.findByText(/That doesn't fit this form/)).toBeInTheDocument();
    expect(dateFields()).toHaveLength(1);
  });
});
