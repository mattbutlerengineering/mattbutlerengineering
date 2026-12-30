import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { GuestNote } from "@mbe/types";

const api = vi.hoisted(() => ({ listGuestNotes: vi.fn() }));

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => ({ recoveryCases: api })),
}));
vi.mock("../../contexts/venue-context-object.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useOptionalVenue: () => ({
    selectedVenue: { id: "v1", ianaTimezone: "America/Toronto", currencyCode: "CAD" },
  }),
}));

import { GuestNotes } from "./GuestNotes.js";

function note(id: string, over: Partial<GuestNote> = {}): GuestNote {
  return {
    id,
    rating: 5,
    tags: ["service", "food"],
    comment: `Note ${id}`,
    submittedAt: "2026-11-21T15:00:00.000Z",
    reservation: {
      id: `res_${id}`,
      guestName: "Ana Diaz",
      date: "2026-11-20",
      startTime: "2026-11-21T00:30:00.000Z",
    },
    ...over,
  };
}

function renderNotes() {
  return render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <GuestNotes venueId="v1" />
      </QueryClientProvider>
    </MemoryRouter>
  );
}

describe("GuestNotes (#15045)", () => {
  beforeEach(() => {
    api.listGuestNotes.mockReset();
  });

  it("shows what a happy guest wrote, their rating and topics, and links to the visit", async () => {
    api.listGuestNotes.mockResolvedValue([note("1", { comment: "Maria was wonderful." })]);
    renderNotes();

    const list = await screen.findByRole("list", { name: "Notes from happy guests" });
    expect(list).toHaveTextContent("Maria was wonderful.");
    expect(within(list).getByText("5 of 5")).toBeInTheDocument();
    expect(within(list).getByText("Service, Food")).toBeInTheDocument();
    expect(
      within(list).getByRole("link", { name: "Ana Diaz · Fri, Nov 20, 7:30 PM" })
    ).toHaveAttribute("href", "/timeline?date=2026-11-20&selected=res_1");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("names a booking without a guest name", async () => {
    api.listGuestNotes.mockResolvedValue([
      note("1", { reservation: { ...note("1").reservation, guestName: null } }),
    ]);
    renderNotes();

    expect(await screen.findByRole("link", { name: /^Guest · / })).toBeInTheDocument();
  });

  it("starts with the three newest and shows the rest on request", async () => {
    const user = userEvent.setup();
    api.listGuestNotes.mockResolvedValue(["1", "2", "3", "4", "5"].map((id) => note(id)));
    renderNotes();

    expect(await screen.findAllByRole("listitem")).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Show all 5 notes" }));

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    const fewer = screen.getByRole("button", { name: "Show fewer" });
    expect(fewer).toHaveFocus();
    await user.click(fewer);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("takes no room when nobody wrote anything", async () => {
    api.listGuestNotes.mockResolvedValue([]);
    const { container } = renderNotes();

    await waitFor(() => expect(api.listGuestNotes).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("says so when the notes cannot load, and tries again", async () => {
    const user = userEvent.setup();
    api.listGuestNotes.mockRejectedValueOnce(new Error("boom")).mockResolvedValue([note("1")]);
    renderNotes();

    expect(await screen.findByText("Couldn't load guest notes.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Note 1")).toBeInTheDocument();
  });
});
