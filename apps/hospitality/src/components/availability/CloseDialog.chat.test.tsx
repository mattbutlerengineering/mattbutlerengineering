import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState } from "@mbe/types";

const auth = { isAuthenticated: true, accessToken: "tok", user: { id: "auth0|me" } };
vi.mock("@mbe/auth/react", () => ({ useAuth: () => auth }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn() }));

const streamNDJSON = vi.hoisted(() => vi.fn());
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (request: unknown) => streamNDJSON(request),
}));

const create = vi.hoisted(() => vi.fn());
const createMany = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useFloorPlans.js", () => ({
  useVenueFloorPlanSections: () => ({ data: [], isLoading: false, error: null }),
}));
vi.mock("../../hooks/useTables.js", () => ({ useTables: () => ({ data: [] }) }));
vi.mock("../../hooks/useClosures.js", () => ({
  useCreateClosure: () => ({ mutateAsync: create, isPending: false }),
  useCreateClosures: () => ({ mutateAsync: createMany, isPending: false }),
  useClosureImpacts: () => ({ data: undefined, isLoading: false, error: null, refetch: vi.fn() }),
  useClosureNoticePreview: () => ({ data: undefined, isLoading: true, error: null }),
  useClosureImpact: () => ({
    data: { reservations: 0, covers: 0, depositsHeld: 0, groups: [] },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => vi.fn() }));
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

import { CloseDialog } from "./CloseDialog.js";
import { fixtureConfig } from "./resolved-day-fixtures.js";

function renderDialog(extra: Partial<React.ComponentProps<typeof CloseDialog>> = {}) {
  const state: AvailabilityConfigState = { config: fixtureConfig(), version: 7, source: "rows" };
  render(
    <ToastProvider>
      <main>
        <CloseDialog
          venueId="venue-1"
          state={state}
          timezone="America/Los_Angeles"
          today="2026-12-01"
          initialDate={null}
          onClose={vi.fn()}
          {...extra}
        />
      </main>
    </ToastProvider>
  );
}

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
    yield { type: "form_patch", patch: { form: "closeVenue", data } };
    yield { type: "text", content: "Done." };
  });
}

describe("CloseDialog chat", () => {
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
    renderDialog();
    expect(screen.queryByRole("button", { name: /fill with chat/i })).not.toBeInTheDocument();
  });

  it("shows no chat on a Host's emergency close, whose request is not the chat's to rewrite", () => {
    renderDialog({ hostLocked: true });
    expect(screen.queryByRole("button", { name: /fill with chat/i })).not.toBeInTheDocument();
  });

  it("fills what and when, shows them on the next turn, and saves nothing", async () => {
    streamPatch({
      what: "service",
      service: "dinner",
      when: "range",
      from: "2026-12-24",
      to: "2026-12-26",
    });
    renderDialog();
    fireEvent.click(toggle());
    await sendToChat("close dinner Dec 24 to 26");
    expect(await screen.findByTestId("form-chat-summary")).toHaveTextContent(/Filled \d+ fields/);

    streamPatch({});
    await sendToChat("what is set");
    const body = JSON.stringify(streamNDJSON.mock.calls[1]![0]);
    expect(body).toContain('"form":"closeVenue"');
    expect(body).toContain('"what":"service"');
    expect(body).toContain('"service":"Dinner"');
    expect(body).toContain('"from":"2026-12-24"');
    expect(body).toContain('"to":"2026-12-26"');
    expect(create).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
  });

  it("refuses a service the venue does not have, and a date in the past", async () => {
    streamPatch({ what: "service", service: "Brunch" });
    renderDialog();
    fireEvent.click(toggle());
    await sendToChat("close brunch");
    expect(await screen.findByText(/No service by that name/)).toBeInTheDocument();

    streamPatch({ when: "date", date: "2026-11-30" });
    await sendToChat("close yesterday");
    expect(await screen.findByText(/is in the past/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });
});
