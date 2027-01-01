import { describe, it, expect, vi, beforeEach } from "vitest";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { goAhead } from "../../test/answer-question.js";
import userEvent from "@testing-library/user-event";
import { ApiClientError } from "@mbe/api-client";
import type { GuestMember } from "@mbe/types";
import { RegularsClubPanel } from "./RegularsClubPanel.js";

const mockUseMembers = vi.fn();
const mockInvite = vi.fn();
const mockRevoke = vi.fn();

vi.mock("../../hooks/useRegularsClub.js", () => ({
  useMembers: (params: unknown) => mockUseMembers(params),
  useInviteMember: () => ({ mutateAsync: mockInvite, isPending: false }),
  useRevokeMember: () => ({ mutateAsync: mockRevoke, isPending: false }),
}));
let selectedVenueId = "venue-1";

let settings: Record<string, unknown> = {};
let viewerRole = "manager";
const mockUpdateVenue = vi.fn();

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId, selectedVenue: { id: selectedVenueId, settings } }),
}));
vi.mock("../../hooks/useVenues.js", () => ({
  useUpdateVenue: () => ({ mutateAsync: mockUpdateVenue, isPending: false }),
}));
vi.mock("../../hooks/useVenueTeam.js", () => ({
  useVenueTeam: () => ({ data: { viewerRole } }),
}));
vi.mock("../../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({ formatInstant: () => "Nov 1, 2026" }),
}));

function member(overrides: Partial<GuestMember> = {}): GuestMember {
  return {
    id: "m1",
    guestId: "g1",
    guestName: "Alice",
    guestEmail: "alice@example.com",
    tier: "REGULAR",
    status: "ACTIVE",
    invitedAt: "2026-11-01T10:00:00.000Z",
    revokedAt: null,
    ...overrides,
  };
}

describe("RegularsClubPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectedVenueId = "venue-1";
    viewerRole = "manager";
    settings = { maxAdvanceBooking: 30, memberLeadDays: 7 };
    mockUseMembers.mockReturnValue({ data: [member()], isLoading: false, error: null });
  });

  it("shows each member's status and a revoke control for active members only", () => {
    mockUseMembers.mockReturnValue({
      data: [member(), member({ id: "m2", guestId: "g2", guestName: "Bob", status: "REVOKED" })],
      isLoading: false,
      error: null,
    });
    render(<RegularsClubPanel />, { wrapper: ToastProvider });

    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Revoked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke Alice" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke Bob" })).not.toBeInTheDocument();
  });

  it("offers a retry for a failed load and does not say there are no members (#14665)", async () => {
    const refetch = vi.fn();
    mockUseMembers.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("boom"),
      refetch,
    });
    render(<RegularsClubPanel />, { wrapper: ToastProvider });

    expect(screen.queryByText("No members yet. Invite a regular above.")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("invites by email and confirms", async () => {
    mockInvite.mockResolvedValue(member());
    const user = userEvent.setup();
    render(<RegularsClubPanel />, { wrapper: ToastProvider });

    await user.type(screen.getByLabelText("Name"), "Cara");
    await user.type(screen.getByLabelText("Email"), "cara@example.com");
    await user.click(screen.getByRole("button", { name: "Send invitation" }));

    await waitFor(() =>
      expect(mockInvite).toHaveBeenCalledWith({
        venueId: "venue-1",
        email: "cara@example.com",
        name: "Cara",
      })
    );
    expect(await screen.findByText("Invitation sent to cara@example.com")).toBeInTheDocument();
  });

  it("rejects a malformed email before calling the API", async () => {
    const user = userEvent.setup();
    render(<RegularsClubPanel />, { wrapper: ToastProvider });

    await user.type(screen.getByLabelText("Name"), "Cara");
    await user.type(screen.getByLabelText("Email"), "not-an-email");
    await user.click(screen.getByRole("button", { name: "Send invitation" }));

    expect(screen.getByText("Please enter a valid email address")).toBeInTheDocument();
    expect(mockInvite).not.toHaveBeenCalled();
  });

  it("shows the server's reason when the invitation email fails", async () => {
    mockInvite.mockRejectedValue(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Failed Dependency",
          status: 424,
          detail: "Cara was added, but the invitation email was not sent.",
        },
        "POST",
        "/api/v1/guests/members"
      )
    );
    const user = userEvent.setup();
    render(<RegularsClubPanel />, { wrapper: ToastProvider });

    await user.type(screen.getByLabelText("Name"), "Cara");
    await user.type(screen.getByLabelText("Email"), "cara@example.com");
    await user.click(screen.getByRole("button", { name: "Send invitation" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cara was added, but the invitation email was not sent."
    );
  });

  it("revokes a member", async () => {
    mockRevoke.mockResolvedValue({ revoked: true });
    const user = userEvent.setup();
    render(<RegularsClubPanel />, { wrapper: ToastProvider });

    await user.click(screen.getByRole("button", { name: "Revoke Alice" }));
    goAhead("Revoke");

    await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith("g1"));
  });

  it("shows no placeholder or empty text for a load under 200 ms, then a skeleton (ADR-057)", () => {
    vi.useFakeTimers();
    try {
      mockUseMembers.mockReturnValue({ data: [], isLoading: true, error: null });
      const { container } = render(<RegularsClubPanel />, { wrapper: ToastProvider });
      expect(screen.queryByText(/No members yet/)).toBeNull();
      expect(
        container.querySelector('[aria-busy="true"], [role="status"] [class*="keleton"]')
      ).toBeNull();
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(container.querySelector('[class*="keleton"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says so when there are no members yet", () => {
    mockUseMembers.mockReturnValue({ data: [], isLoading: false, error: null });
    render(<RegularsClubPanel />, { wrapper: ToastProvider });
    expect(screen.getByText(/No members yet/)).toBeInTheDocument();
  });

  it("ignores synchronous double-submit while an invitation is in flight", async () => {
    const resolvers: Array<(value: GuestMember) => void> = [];
    mockInvite.mockImplementation(
      () =>
        new Promise<GuestMember>((resolve) => {
          resolvers.push(resolve);
        })
    );
    const user = userEvent.setup();
    render(<RegularsClubPanel />, { wrapper: ToastProvider });

    await user.type(screen.getByLabelText("Name"), "Cara");
    await user.type(screen.getByLabelText("Email"), "cara@example.com");
    const submitBtn = screen.getByRole("button", { name: "Send invitation" });
    act(() => {
      submitBtn.click();
      submitBtn.click();
    });

    expect(mockInvite).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!(member());
    });
    expect(await screen.findByText("Invitation sent to cara@example.com")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Name"), "Dan");
    await user.type(screen.getByLabelText("Email"), "dan@example.com");
    await user.click(screen.getByRole("button", { name: "Send invitation" }));
    await waitFor(() => {
      expect(mockInvite).toHaveBeenCalledTimes(2);
    });
  });

  it("ignores synchronous double-click while a revoke is in flight", async () => {
    const user = userEvent.setup();
    const resolvers: Array<(value: { revoked: boolean }) => void> = [];
    mockRevoke.mockImplementation(
      () =>
        new Promise<{ revoked: boolean }>((resolve) => {
          resolvers.push(resolve);
        })
    );
    render(<RegularsClubPanel />, { wrapper: ToastProvider });

    await user.click(screen.getByRole("button", { name: "Revoke Alice" }));
    const revokeBtn = within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Revoke",
    });
    act(() => {
      revokeBtn.click();
      revokeBtn.click();
    });

    expect(mockRevoke).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!({ revoked: true });
    });

    await user.click(screen.getByRole("button", { name: "Revoke Alice" }));
    goAhead("Revoke");
    await waitFor(() => {
      expect(mockRevoke).toHaveBeenCalledTimes(2);
    });
  });

  it("clears the invite draft and error when the selected venue changes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<RegularsClubPanel />, { wrapper: ToastProvider });

    await user.type(screen.getByLabelText("Name"), "Cara");
    await user.type(screen.getByLabelText("Email"), "cara@example.com");

    selectedVenueId = "venue-2";
    rerender(<RegularsClubPanel />);

    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(screen.getByLabelText("Email")).toHaveValue("");
  });

  describe("early booking window", () => {
    const days = () => screen.getByLabelText("Days early");
    const cap = () => screen.getByLabelText("Early bookings per member per week");
    const save = () => screen.getByRole("button", { name: "Save early booking" });

    it("saves the days and the weekly cap as a settings patch", async () => {
      mockUpdateVenue.mockResolvedValue({ id: "venue-1" });
      const user = userEvent.setup();
      render(<RegularsClubPanel />, { wrapper: ToastProvider });

      expect(days()).toHaveValue(7);
      expect(cap()).toHaveValue(2);
      await user.clear(days());
      await user.type(days(), "14");
      await user.clear(cap());
      await user.type(cap(), "3");
      await user.click(save());

      expect(mockUpdateVenue).toHaveBeenCalledWith({
        venueId: "venue-1",
        data: { settingsPatch: { memberLeadDays: 14, memberWeeklyBookingCap: 3 } },
      });
      expect(await screen.findByText("Early booking saved")).toBeInTheDocument();
    });

    it.each(["", "-1", "1.5"])("does not save days early of %j", async (value) => {
      const user = userEvent.setup();
      render(<RegularsClubPanel />, { wrapper: ToastProvider });

      await user.clear(days());
      if (value) await user.type(days(), value);
      await user.click(save());

      expect(mockUpdateVenue).not.toHaveBeenCalled();
      expect(screen.getByText("Enter a whole number from 0 to 365")).toBeInTheDocument();
    });

    it.each(["", "0", "51"])("does not save a weekly cap of %j", async (value) => {
      const user = userEvent.setup();
      render(<RegularsClubPanel />, { wrapper: ToastProvider });

      await user.clear(cap());
      if (value) await user.type(cap(), value);
      await user.click(save());

      expect(mockUpdateVenue).not.toHaveBeenCalled();
      expect(screen.getByText("Enter a whole number from 1 to 50")).toBeInTheDocument();
    });

    it("shows why a save failed", async () => {
      mockUpdateVenue.mockRejectedValue(new Error("boom"));
      const user = userEvent.setup();
      render(<RegularsClubPanel />, { wrapper: ToastProvider });

      await user.click(save());

      expect(await screen.findByRole("alert")).toBeInTheDocument();
    });

    it("is read-only for a host: no form", () => {
      viewerRole = "host";
      render(<RegularsClubPanel />, { wrapper: ToastProvider });

      expect(screen.queryByLabelText("Days early")).not.toBeInTheDocument();
    });

    it("does not warn when members get early days", () => {
      render(<RegularsClubPanel />, { wrapper: ToastProvider });

      expect(screen.queryByText("No early booking yet")).not.toBeInTheDocument();
    });

    it.each([
      [{ maxAdvanceBooking: 30 }, /Set days early above 0/],
      [{ maxAdvanceBooking: 30, memberLeadDays: 0 }, /Set days early above 0/],
      [{ memberLeadDays: 7 }, /no limit on how far ahead.*How far ahead guests can book \(days\)/],
    ])("warns on invite for %o, and still lets the invite go", async (stored, reason) => {
      settings = stored;
      mockInvite.mockResolvedValue(member());
      const user = userEvent.setup();
      render(<RegularsClubPanel />, { wrapper: ToastProvider });

      expect(screen.getByText("No early booking yet")).toBeInTheDocument();
      expect(screen.getByText(reason)).toBeInTheDocument();
      await user.type(screen.getByLabelText("Name"), "Cara");
      await user.type(screen.getByLabelText("Email"), "cara@example.com");
      await user.click(screen.getByRole("button", { name: "Send invitation" }));

      expect(mockInvite).toHaveBeenCalled();
    });
  });
});
