import { describe, it, expect, vi, beforeEach } from "vitest";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { act, render, screen, waitFor } from "@testing-library/react";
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

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId }),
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
    const resolvers: Array<(value: { revoked: boolean }) => void> = [];
    mockRevoke.mockImplementation(
      () =>
        new Promise<{ revoked: boolean }>((resolve) => {
          resolvers.push(resolve);
        })
    );
    render(<RegularsClubPanel />, { wrapper: ToastProvider });

    const revokeBtn = screen.getByRole("button", { name: "Revoke Alice" });
    act(() => {
      revokeBtn.click();
      revokeBtn.click();
    });

    expect(mockRevoke).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!({ revoked: true });
    });

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Revoke Alice" }));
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
});
