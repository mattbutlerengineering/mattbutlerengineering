import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { axe } from "vitest-axe";
import { ApiClientError } from "@mbe/api-client";
import { PartyInviteCard } from "./PartyInviteCard.js";
import enUS from "../../i18n/catalogs/en-US.json";

const createManagedInvite = vi.fn();
const getManagedInviteSummary = vi.fn();
vi.mock("../../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: () => ({ reservations: { createManagedInvite, getManagedInviteSummary } }),
}));

const AXE_OPTIONS = { rules: { "color-contrast": { enabled: false } } };

const shareButton = () => screen.getByRole("button", { name: "Invite your party" });
const inviteUrl = (t: string) => `${window.location.origin}/hospitality/i/${t}`;

function setShare(share: ((data: ShareData) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
}
function setClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

beforeEach(() => {
  vi.clearAllMocks();
  getManagedInviteSummary.mockResolvedValue({
    invited: false,
    confirmed: 0,
    declined: 0,
    partySize: 4,
  });
  createManagedInvite.mockResolvedValue("venue_1.secret");
  setShare(undefined);
  setClipboard(vi.fn().mockResolvedValue(undefined));
});

afterEach(() => {
  setShare(undefined);
});

describe("PartyInviteCard", () => {
  it("shares through navigator.share when it exists, with the invite link", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setShare(share);
    render(<PartyInviteCard token="tok-abc" />);
    fireEvent.click(shareButton());
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(createManagedInvite).toHaveBeenCalledWith("tok-abc");
    expect(share.mock.calls[0]![0].url).toBe(inviteUrl("venue_1.secret"));
    expect(share.mock.calls[0]![0].url).not.toContain("tok-abc");
  });

  it("copies the link and says so when navigator.share is unavailable", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard(writeText);
    render(<PartyInviteCard token="tok-abc" />);
    fireEvent.click(shareButton());
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(inviteUrl("venue_1.secret")));
    expect((await screen.findByRole("status")).textContent).toBe("Link copied");
  });

  it("mints the invite once and reuses it for later shares", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard(writeText);
    render(<PartyInviteCard token="tok-abc" />);
    fireEvent.click(shareButton());
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    fireEvent.click(shareButton());
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(createManagedInvite).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when the guest dismisses the share sheet", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("cancelled", "AbortError"));
    setShare(share);
    render(<PartyInviteCard token="tok-abc" />);
    fireEvent.click(shareButton());
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows an error when the invite cannot be created", async () => {
    createManagedInvite.mockRejectedValue(
      new ApiClientError({ type: "about:blank", title: "x", status: 500, detail: "boom" })
    );
    render(<PartyInviteCard token="tok-abc" />);
    fireEvent.click(shareButton());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/couldn.t create/i);
    expect(alert.textContent).toContain("Invitation link not created");
  });

  it.each([
    [
      "sharing",
      () => setShare(vi.fn().mockRejectedValue(new DOMException("not allowed", "NotAllowedError"))),
    ],
    [
      "copying",
      () => setClipboard(vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError"))),
    ],
  ])("hands the link over when the browser refuses %s it (#15166)", async (_, refuse) => {
    refuse();
    render(<PartyInviteCard token="tok-abc" />);
    fireEvent.click(shareButton());

    const link = await screen.findByRole("textbox", { name: "Invitation link" });
    expect(link).toHaveValue(inviteUrl("venue_1.secret"));
    expect(screen.queryByText("Invitation link not created")).not.toBeInTheDocument();
  });

  it("shows the live RSVP count once the party has been invited", async () => {
    getManagedInviteSummary.mockResolvedValue({
      invited: true,
      confirmed: 4,
      declined: 1,
      partySize: 5,
    });
    render(<PartyInviteCard token="tok-abc" />);
    expect(await screen.findByText("4 of 5 confirmed")).toBeDefined();
    expect(getManagedInviteSummary).toHaveBeenCalledWith("tok-abc");
  });

  it("shows no count before anyone has been invited", async () => {
    render(<PartyInviteCard token="tok-abc" />);
    await waitFor(() => expect(getManagedInviteSummary).toHaveBeenCalled());
    expect(screen.queryByText(/confirmed/)).toBeNull();
  });

  it("mints a fresh invite and clears stale summary and copied state when token changes", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard(writeText);
    getManagedInviteSummary.mockImplementation((tok: string) =>
      Promise.resolve(
        tok === "tok-a"
          ? { invited: true, confirmed: 2, declined: 0, partySize: 4 }
          : { invited: false, confirmed: 0, declined: 0, partySize: 2 }
      )
    );
    createManagedInvite.mockResolvedValueOnce("invite-a").mockResolvedValueOnce("invite-b");

    const { rerender } = render(<PartyInviteCard token="tok-a" />);
    expect(await screen.findByText("2 of 4 confirmed")).toBeDefined();

    fireEvent.click(shareButton());
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(inviteUrl("invite-a")));
    expect(await screen.findByRole("status")).toHaveTextContent("Link copied");

    rerender(<PartyInviteCard token="tok-b" />);
    expect(screen.queryByText(/2 of 4 confirmed/)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");

    fireEvent.click(shareButton());
    await waitFor(() => expect(createManagedInvite).toHaveBeenCalledWith("tok-b"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(inviteUrl("invite-b")));
  });

  it("ignores an in-flight invite creation if token changes before it resolves", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard(writeText);
    let resolveInviteA!: (value: string) => void;
    createManagedInvite.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveInviteA = resolve;
      })
    );

    const { rerender } = render(<PartyInviteCard token="tok-a" />);
    fireEvent.click(shareButton());
    expect(shareButton()).toBeDisabled();

    rerender(<PartyInviteCard token="tok-b" />);
    expect(shareButton()).not.toBeDisabled();

    await act(async () => {
      resolveInviteA("invite-a");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(writeText).not.toHaveBeenCalled();
  });

  it("has no axe violations", async () => {
    const { container } = render(
      <main>
        <PartyInviteCard token="tok-abc" />
      </main>
    );
    await waitFor(() => expect(getManagedInviteSummary).toHaveBeenCalled());
    expect((await axe(container, AXE_OPTIONS)).violations).toEqual([]);
  });
});

describe("PartyInviteCard envelope", () => {
  it("delivers the invite hint in an open envelope (#11273)", async () => {
    const { container } = render(<PartyInviteCard token="tok" />);
    await waitFor(() => expect(getManagedInviteSummary).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('[data-open="true"]')?.textContent).toContain(
      enUS.partyInvite.hint
    );
    expect(screen.getByText("For your party")).toBeVisible();
  });
});
