import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { GuestCard } from "./GuestCard.js";
import type { Guest, Reservation } from "@mbe/types";
import { VenueContext, type VenueContextValue } from "../../contexts/venue-context-object.js";
import { localeRuntime } from "../../i18n/runtime.js";
import esMX from "../../i18n/catalogs/es-MX.json";

// Mock scrollIntoView for JSDOM
window.HTMLElement.prototype.scrollIntoView = vi.fn();

/* ── Hook mocks ─────────────────────────────────────── */

const mockUseGuest = vi.fn();
const mockUseReservations = vi.fn();
const mockAddStaffNoteMutateAsync = vi.fn();
const mockUseAddStaffNote = vi.fn();

vi.mock("../../hooks/useGuests.js", () => ({
  useGuest: (id: string) => mockUseGuest(id),
  useAddStaffNote: () => mockUseAddStaffNote(),
}));

vi.mock("../../hooks/useReservations.js", () => ({
  useReservations: (params: unknown) => mockUseReservations(params),
}));

/* ── Fixtures ───────────────────────────────────────── */

function makeGuest(overrides: Partial<Guest> = {}): Guest {
  return {
    id: "guest-1",
    venueId: "venue-1",
    name: "Alice Smith",
    email: "alice@example.com",
    phone: "+1 555 000 0001",
    notes: null,
    visitCount: 5,
    noShowCount: 0,
    riskScore: "trusted",
    lifetimeSpend: "250.00",
    lastVisit: "2026-04-01T00:00:00.000Z",
    tags: ["vip"],
    dietaryRestrictions: null,
    communicationPreference: "both",
    staffNotes: [],
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "res-1",
    date: "2026-03-15",
    startTime: "2026-03-15T18:00:00.000Z",
    endTime: "2026-03-15T20:00:00.000Z",
    partySize: 2,
    status: "COMPLETED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Alice Smith",
    guestEmail: "alice@example.com",
    guestPhone: null,
    guestId: "guest-1",
    userId: null,
    tableId: "table-1",
    venueId: "venue-1",
    occasion: "birthday",
    seatingPreference: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-15T20:00:00.000Z",
    ...overrides,
  };
}

/* ── Setup default mocks ─────────────────────────────── */

beforeEach(() => {
  vi.clearAllMocks();
  mockUseGuest.mockReturnValue({
    data: makeGuest(),
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });
  mockUseReservations.mockReturnValue({
    data: [],
    isLoading: false,
    error: null,
  });
  mockUseAddStaffNote.mockReturnValue({
    mutateAsync: mockAddStaffNoteMutateAsync,
    isPending: false,
  });
  mockAddStaffNoteMutateAsync.mockResolvedValue(makeGuest());
});

/* ── Tests ───────────────────────────────────────────── */

describe("GuestCard", () => {
  describe("loading state", () => {
    it("renders skeleton while loading", () => {
      mockUseGuest.mockReturnValue({
        data: undefined,
        isLoading: true,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByTestId("guest-card-loading")).toBeDefined();
    });
  });

  it("shows the notes saved on the profile (#15025)", () => {
    mockUseGuest.mockReturnValue({
      data: makeGuest({ notes: "Severe shellfish allergy" }),
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<GuestCard guestId="guest-1" />);
    expect(screen.getByRole("group", { name: "Profile Notes" })).toHaveTextContent(
      "Severe shellfish allergy"
    );
  });

  describe("error state", () => {
    it("renders error message when fetch fails", () => {
      mockUseGuest.mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error("Not found"),
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByTestId("guest-card-error")).toBeDefined();
    });

    it("keeps the guest on screen when a later refresh fails (#14862)", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest(),
        isLoading: false,
        error: new Error("Network error"),
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText("Alice Smith")).toBeInTheDocument();
      expect(screen.queryByTestId("guest-card-error")).toBeNull();
      expect(screen.getByText("Couldn't refresh")).toBeInTheDocument();
    });

    it("titles the load-failure alert", () => {
      mockUseGuest.mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error("Not found"),
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText("Guest profile unavailable")).toBeDefined();
      expect(screen.getByText("Failed to load guest profile.")).toBeDefined();
    });

    it("renders retry button in error state", () => {
      const refetch = vi.fn();
      mockUseGuest.mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error("Network error"),
        refetch,
      });
      render(<GuestCard guestId="guest-1" />);
      const btn = screen.getByRole("button", { name: /retry/i });
      fireEvent.click(btn);
      expect(refetch).toHaveBeenCalledOnce();
    });
  });

  describe("empty / no guest", () => {
    it("renders nothing when guestId is null", () => {
      const { container } = render(<GuestCard guestId={null} />);
      expect(container.firstChild).toBeNull();
    });
  });

  describe("header", () => {
    it("renders guest name", () => {
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText("Alice Smith")).toBeDefined();
    });

    it("renders visit count", () => {
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText(/5\s*visits?/i)).toBeDefined();
    });

    it("shows VIP badge when visitCount >= 10 and has vip tag", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({ visitCount: 12, tags: ["vip"] }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText("VIP")).toBeDefined();
    });

    it("shows Repeat badge when visitCount >= 2 and not VIP", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({ visitCount: 3, tags: [] }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText("Repeat")).toBeDefined();
    });

    it("shows New badge when visitCount is 0 or 1", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({ visitCount: 1, tags: [] }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText("New")).toBeDefined();
    });
  });

  describe("allergy warnings", () => {
    it("shows allergy banner when dietary restrictions include known allergens", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({ dietaryRestrictions: ["nut", "shellfish"] }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByTestId("allergy-warning-banner")).toBeDefined();
    });

    it("does not show allergy banner when no allergens", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({ dietaryRestrictions: ["vegan"] }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.queryByTestId("allergy-warning-banner")).toBeNull();
    });

    it("does not show allergy banner when dietaryRestrictions is null", () => {
      render(<GuestCard guestId="guest-1" />);
      expect(screen.queryByTestId("allergy-warning-banner")).toBeNull();
    });

    it("shows all allergen names in banner", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({ dietaryRestrictions: ["nut", "dairy"] }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      const banner = screen.getByTestId("allergy-warning-banner");
      expect(banner.textContent).toContain("nut");
      expect(banner.textContent).toContain("dairy");
    });
  });

  describe("dietary restrictions", () => {
    it("renders dietary restrictions as badges", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({ dietaryRestrictions: ["vegan", "gluten-free"] }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText("vegan")).toBeDefined();
      expect(screen.getByText("gluten-free")).toBeDefined();
    });

    it("does not render dietary section when null", () => {
      render(<GuestCard guestId="guest-1" />);
      expect(screen.queryByTestId("dietary-restrictions")).toBeNull();
    });

    describe("in es-MX", () => {
      afterEach(async () => {
        await act(async () => {
          await localeRuntime.i18n.changeLanguage("en-US");
        });
      });

      it("shows the localized label, not the raw slug, for a preset restriction", async () => {
        localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
        await localeRuntime.i18n.changeLanguage("es-MX");
        mockUseGuest.mockReturnValue({
          data: makeGuest({ dietaryRestrictions: ["nut-free"] }),
          isLoading: false,
          error: null,
          refetch: vi.fn(),
        });
        render(<GuestCard guestId="guest-1" />);
        expect(screen.getByTestId("allergy-warning-banner").textContent).toContain(
          "sin frutos secos"
        );
        expect(screen.getByTestId("allergy-warning-banner").textContent).not.toContain("nut-free");
        expect(screen.getByTestId("dietary-restrictions").textContent).toContain(
          "sin frutos secos"
        );
      });
    });
  });

  describe("contact", () => {
    it("renders email", () => {
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText("alice@example.com")).toBeDefined();
    });

    it("renders phone", () => {
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText("+1 555 000 0001")).toBeDefined();
    });

    it("renders email as mailto link", () => {
      render(<GuestCard guestId="guest-1" />);
      const link = screen.getByRole("link", { name: /alice@example.com/i });
      expect(link.getAttribute("href")).toBe("mailto:alice@example.com");
    });

    it("renders phone as tel link", () => {
      render(<GuestCard guestId="guest-1" />);
      const link = screen.getByRole("link", { name: /\+1 555 000 0001/i });
      expect(link.getAttribute("href")).toContain("tel:");
    });
  });

  describe("occasion history", () => {
    it("shows occasions from linked reservations", () => {
      mockUseReservations.mockReturnValue({
        data: [
          makeReservation({ occasion: "birthday", date: "2026-03-15" }),
          makeReservation({ id: "res-2", occasion: "anniversary", date: "2026-01-08" }),
        ],
        isLoading: false,
        error: null,
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText(/birthday/i)).toBeDefined();
      expect(screen.getByText(/anniversary/i)).toBeDefined();
    });

    it("says which year an occasion was (#14712)", () => {
      mockUseReservations.mockReturnValue({
        data: [makeReservation({ occasion: "birthday", date: "2024-03-15" })],
        isLoading: false,
        error: null,
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText(/birthday.*Mar 15, 2024/i)).toBeInTheDocument();
    });

    it.each(["CANCELLED", "NO_SHOW"] as const)(
      "leaves a %s booking's occasion out of the history",
      (status) => {
        mockUseReservations.mockReturnValue({
          data: [makeReservation({ occasion: "birthday", status })],
          isLoading: false,
          error: null,
        });
        render(<GuestCard guestId="guest-1" />);
        expect(screen.queryByTestId("occasion-history")).toBeNull();
      }
    );

    it("shows a date-only reservation date as that calendar day in a western device zone", () => {
      const previousTz = process.env.TZ;
      process.env.TZ = "America/Los_Angeles";
      try {
        mockUseReservations.mockReturnValue({
          data: [makeReservation({ occasion: "birthday", date: "2026-05-10" })],
          isLoading: false,
          error: null,
        });
        render(<GuestCard guestId="guest-1" />);
        expect(screen.getByText(/birthday.*May 10/i)).toBeDefined();
      } finally {
        process.env.TZ = previousTz;
      }
    });

    it("omits reservations with no occasion or occasion=none", () => {
      mockUseReservations.mockReturnValue({
        data: [
          makeReservation({ occasion: null }),
          makeReservation({ id: "res-2", occasion: "none" }),
        ],
        isLoading: false,
        error: null,
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.queryByTestId("occasion-history")).toBeNull();
    });

    it("does not render occasion section when no reservations", () => {
      render(<GuestCard guestId="guest-1" />);
      expect(screen.queryByTestId("occasion-history")).toBeNull();
    });
  });

  describe("staff notes", () => {
    it("shows latest 3 staff notes", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({
          staffNotes: [
            { text: "Note 1", createdBy: "staff-1", createdAt: "2026-04-01T10:00:00.000Z" },
            { text: "Note 2", createdBy: "staff-2", createdAt: "2026-04-02T10:00:00.000Z" },
            { text: "Note 3", createdBy: "staff-3", createdAt: "2026-04-03T10:00:00.000Z" },
            { text: "Note 4", createdBy: "staff-4", createdAt: "2026-04-04T10:00:00.000Z" },
          ],
        }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      // Latest 3 shown (Note 4, Note 3, Note 2)
      expect(screen.getByText("Note 4")).toBeDefined();
      expect(screen.getByText("Note 3")).toBeDefined();
      expect(screen.getByText("Note 2")).toBeDefined();
      expect(screen.queryByText("Note 1")).toBeNull();
    });

    it("shows show all button when more than 3 notes", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({
          staffNotes: [
            { text: "Note 1", createdBy: "staff-1", createdAt: "2026-04-01T10:00:00.000Z" },
            { text: "Note 2", createdBy: "staff-2", createdAt: "2026-04-02T10:00:00.000Z" },
            { text: "Note 3", createdBy: "staff-3", createdAt: "2026-04-03T10:00:00.000Z" },
            { text: "Note 4", createdBy: "staff-4", createdAt: "2026-04-04T10:00:00.000Z" },
          ],
        }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByRole("button", { name: /show all/i })).toBeDefined();
    });

    it("expands to show all notes when show all clicked", async () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({
          staffNotes: [
            { text: "Note 1", createdBy: "staff-1", createdAt: "2026-04-01T10:00:00.000Z" },
            { text: "Note 2", createdBy: "staff-2", createdAt: "2026-04-02T10:00:00.000Z" },
            { text: "Note 3", createdBy: "staff-3", createdAt: "2026-04-03T10:00:00.000Z" },
            { text: "Note 4", createdBy: "staff-4", createdAt: "2026-04-04T10:00:00.000Z" },
          ],
        }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      fireEvent.click(screen.getByRole("button", { name: /show all/i }));
      await waitFor(() => {
        expect(screen.getByText("Note 1")).toBeDefined();
      });
    });

    it("does not show show all when 3 or fewer notes", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({
          staffNotes: [
            { text: "Note 1", createdBy: "staff-1", createdAt: "2026-04-01T10:00:00.000Z" },
            { text: "Note 2", createdBy: "staff-2", createdAt: "2026-04-02T10:00:00.000Z" },
          ],
        }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.queryByRole("button", { name: /show all/i })).toBeNull();
    });

    it("does not render notes section when staffNotes empty", () => {
      render(<GuestCard guestId="guest-1" />);
      expect(screen.queryByTestId("staff-notes")).toBeNull();
    });
  });

  describe("add note inline action", () => {
    it("renders Add Note button", () => {
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByRole("button", { name: /add note/i })).toBeDefined();
    });

    it("shows textarea after clicking Add Note", async () => {
      render(<GuestCard guestId="guest-1" />);
      fireEvent.click(screen.getByRole("button", { name: /add note/i }));
      await waitFor(() => {
        expect(screen.getByPlaceholderText(/type a note/i)).toBeDefined();
      });
    });

    it("calls addNote mutation on submit", async () => {
      render(<GuestCard guestId="guest-1" />);
      fireEvent.click(screen.getByRole("button", { name: /add note/i }));
      const textarea = await screen.findByPlaceholderText(/type a note/i);
      fireEvent.change(textarea, { target: { value: "Great guest" } });
      fireEvent.click(screen.getByRole("button", { name: /save note/i }));
      await waitFor(() => {
        expect(mockAddStaffNoteMutateAsync).toHaveBeenCalledWith({
          guestId: "guest-1",
          text: "Great guest",
        });
      });
    });

    it("hides form after successful note save", async () => {
      render(<GuestCard guestId="guest-1" />);
      fireEvent.click(screen.getByRole("button", { name: /add note/i }));
      const textarea = await screen.findByPlaceholderText(/type a note/i);
      fireEvent.change(textarea, { target: { value: "Great guest" } });
      fireEvent.click(screen.getByRole("button", { name: /save note/i }));
      await waitFor(() => {
        expect(screen.queryByPlaceholderText(/type a note/i)).toBeNull();
      });
    });

    it("cancel hides the note form without saving", async () => {
      render(<GuestCard guestId="guest-1" />);
      fireEvent.click(screen.getByRole("button", { name: /add note/i }));
      await screen.findByPlaceholderText(/type a note/i);
      fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
      await waitFor(() => {
        expect(screen.queryByPlaceholderText(/type a note/i)).toBeNull();
      });
      expect(mockAddStaffNoteMutateAsync).not.toHaveBeenCalled();
    });

    it("save note button disabled when textarea empty", async () => {
      render(<GuestCard guestId="guest-1" />);
      fireEvent.click(screen.getByRole("button", { name: /add note/i }));
      await screen.findByPlaceholderText(/type a note/i);
      expect(screen.getByRole("button", { name: /save note/i })).toBeDisabled();
    });

    it("surfaces an error alert and preserves the draft when saving a note fails", async () => {
      mockAddStaffNoteMutateAsync.mockRejectedValueOnce(new Error("Network error"));
      render(<GuestCard guestId="guest-1" />);
      fireEvent.click(screen.getByRole("button", { name: /add note/i }));
      const textarea = await screen.findByPlaceholderText(/type a note/i);
      fireEvent.change(textarea, { target: { value: "Nut allergy" } });
      fireEvent.click(screen.getByRole("button", { name: /save note/i }));
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/type a note/i)).toHaveValue("Nut allergy");
    });

    it("ignores synchronous double-click while saving a note", async () => {
      const resolvers: Array<(value: Guest) => void> = [];
      mockAddStaffNoteMutateAsync.mockImplementation(
        () =>
          new Promise<Guest>((resolve) => {
            resolvers.push(resolve);
          })
      );
      render(<GuestCard guestId="guest-1" />);
      fireEvent.click(screen.getByRole("button", { name: /add note/i }));
      const textarea = await screen.findByPlaceholderText(/type a note/i);
      fireEvent.change(textarea, { target: { value: "Window table" } });
      const saveBtn = screen.getByRole("button", { name: /save note/i });
      act(() => {
        saveBtn.click();
        saveBtn.click();
      });

      expect(mockAddStaffNoteMutateAsync).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolvers[0]!(makeGuest());
      });
      await waitFor(() => {
        expect(screen.queryByPlaceholderText(/type a note/i)).toBeNull();
      });

      fireEvent.click(screen.getByRole("button", { name: /add note/i }));
      const nextTextarea = await screen.findByPlaceholderText(/type a note/i);
      fireEvent.change(nextTextarea, { target: { value: "Second note" } });
      fireEvent.click(screen.getByRole("button", { name: /save note/i }));
      await waitFor(() => {
        expect(mockAddStaffNoteMutateAsync).toHaveBeenCalledTimes(2);
      });
    });

    it("resets the note draft and expanded notes state when guestId changes", async () => {
      const { rerender } = render(<GuestCard guestId="guest-1" />);
      fireEvent.click(screen.getByRole("button", { name: /add note/i }));
      const textarea = await screen.findByPlaceholderText(/type a note/i);
      fireEvent.change(textarea, { target: { value: "Draft for Alice" } });

      rerender(<GuestCard guestId="guest-2" />);
      expect(screen.queryByPlaceholderText(/type a note/i)).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: /add note/i }));
      expect(await screen.findByPlaceholderText(/type a note/i)).toHaveValue("");
    });
  });

  describe("quick actions", () => {
    it("renders Edit Profile link when onEditProfile provided", () => {
      render(<GuestCard guestId="guest-1" onEditProfile={vi.fn()} />);
      expect(screen.getByRole("button", { name: /edit profile/i })).toBeDefined();
    });
  });

  describe("no-show risk display", () => {
    it("does not show no-show section when noShowCount is 0", () => {
      render(<GuestCard guestId="guest-1" />);
      expect(screen.queryByTestId("no-show-risk")).toBeNull();
    });

    it("shows no-show count and risk badge when noShowCount > 0", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({ noShowCount: 1, riskScore: "standard" }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      const section = screen.getByTestId("no-show-risk");
      expect(section).toBeDefined();
      expect(section.textContent).toMatch(/1/);
    });

    it("shows risky badge for a guest with 2+ no-shows", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({ noShowCount: 2, riskScore: "risky" }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByTestId("no-show-risk")).toBeDefined();
      expect(screen.getByText(/risky/i)).toBeDefined();
    });

    it("shows standard badge for a guest with 1 no-show", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({ noShowCount: 1, riskScore: "standard" }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      render(<GuestCard guestId="guest-1" />);
      expect(screen.getByText(/standard/i)).toBeDefined();
    });
  });

  // #8256 (Sentry HOSPITALITY-E): the history request names the current venue
  // so the API authorises and scopes it against that venue.
  describe("reservation history request", () => {
    it("sends the selected venueId with guestId", () => {
      const venue = { selectedVenueId: "venue-7" } as unknown as VenueContextValue;
      render(
        <VenueContext.Provider value={venue}>
          <GuestCard guestId="guest-1" />
        </VenueContext.Provider>
      );
      expect(mockUseReservations).toHaveBeenCalledWith(
        expect.objectContaining({ guestId: "guest-1", venueId: "venue-7", limit: 20 })
      );
    });

    it("sends guestId alone outside a venue provider", () => {
      render(<GuestCard guestId="guest-1" />);
      const params = mockUseReservations.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).toMatchObject({ guestId: "guest-1" });
      expect(params.venueId).toBeUndefined();
    });
  });
});
