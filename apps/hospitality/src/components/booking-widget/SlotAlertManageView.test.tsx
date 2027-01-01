/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { goAhead } from "../../test/answer-question.js";
import {
  QueryClient,
  QueryClientProvider,
  notifyManager,
  onlineManager,
} from "@tanstack/react-query";
import { ApiClientError } from "@mbe/api-client";
import type { SlotAlertStatusView } from "@mbe/types";
import { SlotAlertManageView } from "./SlotAlertManageView.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  ConfirmDialog: ({
    open,
    title,
    confirmLabel,
    onConfirm,
  }: {
    open: boolean;
    title: string;
    confirmLabel: string;
    onConfirm: () => void;
  }) =>
    open ? (
      <div role="alertdialog" aria-label={title}>
        <button onClick={onConfirm}>{confirmLabel}</button>
      </div>
    ) : null,
  Button: ({ children, disabled, onClick, type }: any) => (
    <button disabled={disabled} onClick={onClick} type={type ?? "button"}>
      {children}
    </button>
  ),
  Alert: ({ children, title, variant }: any) => (
    <div role="alert" data-variant={variant}>
      <strong>{title}</strong>
      <span>{children}</span>
    </div>
  ),
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  EmptyState: ({ heading, description, action }: any) => (
    <div>
      <h1>{heading}</h1>
      <p>{description}</p>
      {action}
    </div>
  ),
  Heading: ({ children, level = 2 }: any) => {
    const Tag = `h${level}` as any;
    return <Tag>{children}</Tag>;
  },
  Stack: ({ children }: any) => <div>{children}</div>,
  Text: ({ children, as: As = "span" }: any) => <As>{children}</As>,
}));

// So a refetch reaches the page within the same `act`, not on a later timer.
notifyManager.setScheduler(queueMicrotask);

function makeApi() {
  return {
    publicVenue: {
      slotAlertStatus: vi.fn(),
      declineSlotAlert: vi.fn(),
      cancelSlotAlert: vi.fn(),
      claimSlotAlert: vi.fn(),
    },
  };
}

function renderView(
  props: Omit<Partial<Parameters<typeof SlotAlertManageView>[0]>, "api"> & { api: any }
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <SlotAlertManageView
        venueSlug="the-oak-table"
        manageToken="mgr-tok-1"
        venueTimezone="UTC"
        {...props}
      />
    </QueryClientProvider>
  );
  const refresh = () => act(() => client.refetchQueries({ queryKey: ["slotAlertStatus"] }));
  return { ...view, refresh };
}

const BASE_WAITING: SlotAlertStatusView = {
  id: "alert-1",
  date: "2099-07-18",
  windowStartMin: 1140,
  windowEndMin: 1260,
  partySize: 2,
  status: "WAITING",
  notifiedAt: null,
  expiresAt: null,
  declinedAt: null,
  createdAt: "2026-12-20T00:00:00.000Z",
};

const BASE_NOTIFIED: SlotAlertStatusView = {
  ...BASE_WAITING,
  status: "NOTIFIED",
  notifiedAt: "2026-12-20T12:00:00.000Z",
  expiresAt: "2099-07-18T12:15:00.000Z",
};

function apiError(status: number, title: string, detail: string) {
  return new ApiClientError(
    { type: "about:blank", title, status, detail },
    "POST",
    "/public/v1/venues/the-oak-table/slot-alerts"
  );
}

describe("SlotAlertManageView (#13122)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ends a window that runs to midnight at 12:00 AM (#14463)", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockResolvedValue({
      ...BASE_WAITING,
      windowStartMin: 1260,
      windowEndMin: 1440,
    });
    renderView({ api });
    expect((await screen.findAllByText(/9:00 PM – 12:00 AM/)).length).toBeGreaterThan(0);
  });

  it("shows invalid link empty state with return to search when token or venue is missing", () => {
    const api = makeApi();
    renderView({ api, manageToken: null });
    expect(screen.getByRole("heading", { name: /invalid or missing link/i })).toBeDefined();
    expect(screen.getByRole("link", { name: /return to search/i }).getAttribute("href")).toContain(
      "/book/the-oak-table"
    );
    expect(api.publicVenue.slotAlertStatus).not.toHaveBeenCalled();
  });

  it("shows WAITING status details, no-guarantee notice, and cancels the request cleanly", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockResolvedValueOnce(BASE_WAITING);
    api.publicVenue.cancelSlotAlert.mockResolvedValueOnce({
      ...BASE_WAITING,
      status: "CANCELLED",
    });

    renderView({ api });

    expect(await screen.findByRole("heading", { name: /waiting for an opening/i })).toBeDefined();
    expect(screen.getByText(/does not guarantee a table/i)).toBeDefined();
    expect(screen.getByText(/Prime dinner/i)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /cancel request/i }));
    goAhead("Cancel request");

    expect(await screen.findByRole("heading", { name: /request cancelled/i })).toBeDefined();
    expect(api.publicVenue.cancelSlotAlert).toHaveBeenCalledWith("the-oak-table", "mgr-tok-1");
    expect(screen.queryByRole("button", { name: /cancel request/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /decline offer/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /retry|try again/i })).toBeNull();
    expect(screen.getByRole("link", { name: /return to search/i })).toBeDefined();
  });

  it("shows NOTIFIED offer with claim link/action and declines to terminal declined state", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockResolvedValueOnce(BASE_NOTIFIED);
    api.publicVenue.declineSlotAlert.mockResolvedValueOnce({
      ...BASE_NOTIFIED,
      status: "CANCELLED",
      declinedAt: "2026-12-20T12:05:00.000Z",
    });

    renderView({ api, claimToken: "claim-tok-1" });

    expect(await screen.findByRole("heading", { name: /a table is available/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /claim table/i })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /decline offer/i }));
    goAhead("Decline offer");

    expect(await screen.findByRole("heading", { name: /offer declined/i })).toBeDefined();
    expect(api.publicVenue.declineSlotAlert).toHaveBeenCalledWith("the-oak-table", "mgr-tok-1");
    expect(screen.queryByRole("button", { name: /decline offer/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /claim table/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /retry|try again/i })).toBeNull();
  });

  it("says which time is on offer, on the day it falls on (#15178)", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockResolvedValue({
      ...BASE_NOTIFIED,
      offeredStartTime: "2099-07-18T23:30:00.000Z",
    });
    const { unmount } = renderView({ api, claimToken: "claim-tok-1" });
    expect(await screen.findByText("Time on offer")).toBeInTheDocument();
    expect(screen.getByText(/^11:30\sPM$/)).toBeInTheDocument();
    expect(screen.getByText(/July 18/)).toBeInTheDocument();
    unmount();

    // Half past midnight belongs to the 18th's service, but the guest turns up on the 19th.
    api.publicVenue.slotAlertStatus.mockResolvedValue({
      ...BASE_NOTIFIED,
      offeredStartTime: "2099-07-19T00:30:00.000Z",
    });
    renderView({ api, claimToken: "claim-tok-1" });
    expect(await screen.findByText(/^12:30\sAM$/)).toBeInTheDocument();
    expect(screen.getByText(/July 19/)).toBeInTheDocument();
  });

  it("does not give the offered time on the device's clock while the venue's zone is unknown (#15178)", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockResolvedValue({
      ...BASE_NOTIFIED,
      offeredStartTime: "2099-07-18T23:30:00.000Z",
    });
    renderView({ api, claimToken: "claim-tok-1", venueTimezone: undefined });
    expect(await screen.findByRole("button", { name: /claim table/i })).toBeInTheDocument();
    expect(screen.queryByText("Time on offer")).not.toBeInTheDocument();
  });

  it("notices an offer while the page stays open, and says where to claim it (#14974)", async () => {
    vi.useFakeTimers();
    try {
      const api = makeApi();
      api.publicVenue.slotAlertStatus.mockResolvedValue(BASE_WAITING);
      renderView({ api });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole("heading", { name: /waiting for an opening/i })).toBeDefined();

      api.publicVenue.slotAlertStatus.mockResolvedValue(BASE_NOTIFIED);
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(screen.getByRole("heading", { name: /a table is available/i })).toBeDefined();
      expect(screen.getByText(/use the link in the message we sent you/i)).toBeDefined();

      api.publicVenue.slotAlertStatus.mockResolvedValue({ ...BASE_NOTIFIED, status: "EXPIRED" });
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      const calls = api.publicVenue.slotAlertStatus.mock.calls.length;
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      expect(api.publicVenue.slotAlertStatus).toHaveBeenCalledTimes(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops rereading once the link is no longer good (#14974)", async () => {
    vi.useFakeTimers();
    try {
      const api = makeApi();
      api.publicVenue.slotAlertStatus.mockResolvedValue(BASE_NOTIFIED);
      renderView({ api });
      await act(() => vi.advanceTimersByTimeAsync(0));
      api.publicVenue.slotAlertStatus.mockRejectedValue(apiError(404, "Not Found", "Gone"));
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(screen.queryByRole("heading", { name: /a table is available/i })).toBeNull();

      const calls = api.publicVenue.slotAlertStatus.mock.calls.length;
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      expect(api.publicVenue.slotAlertStatus).toHaveBeenCalledTimes(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles 409 already-claimed and 410 expired claim errors clearly without retry", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockResolvedValueOnce(BASE_NOTIFIED);
    api.publicVenue.claimSlotAlert.mockRejectedValueOnce(
      apiError(409, "Already Claimed", "This table has already been claimed.")
    );

    renderView({ api, claimToken: "claim-tok-taken" });
    fireEvent.click(await screen.findByRole("button", { name: /claim table/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/already been claimed/i);
    expect(screen.getByRole("link", { name: /return to search/i })).toBeDefined();
    expect(screen.queryByRole("button", { name: /claim table/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /retry|try again/i })).toBeNull();
  });

  it("handles 410 expired claim error clearly with return to search link", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockResolvedValueOnce(BASE_NOTIFIED);
    api.publicVenue.claimSlotAlert.mockRejectedValueOnce(
      apiError(410, "Claim Expired", "This claim link has expired.")
    );

    renderView({ api, claimToken: "claim-tok-expired" });
    fireEvent.click(await screen.findByRole("button", { name: /claim table/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/expired/i);
    expect(screen.getByRole("link", { name: /return to search/i })).toBeDefined();
    expect(screen.queryByRole("button", { name: /claim table/i })).toBeNull();
  });

  it.each([
    [409, "Table already claimed"],
    [410, "Offer expired"],
  ])(
    "stops saying a table is available once a claim is refused with %i (#15202)",
    async (code, said) => {
      const api = makeApi();
      api.publicVenue.slotAlertStatus.mockResolvedValue(BASE_NOTIFIED);
      api.publicVenue.claimSlotAlert.mockRejectedValue(apiError(code, "Refused", "Refused."));
      renderView({ api, claimToken: "claim-tok-late" });
      fireEvent.click(await screen.findByRole("button", { name: /claim table/i }));
      expect(await screen.findByRole("heading", { level: 1, name: said })).toBeInTheDocument();
      expect(screen.queryByText("A table is available")).not.toBeInTheDocument();
      expect(screen.queryByText(/ready for you to claim/)).not.toBeInTheDocument();
    }
  );

  it("does not call the link expired when a claim fails for a passing reason", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockResolvedValueOnce(BASE_NOTIFIED);
    api.publicVenue.claimSlotAlert.mockRejectedValueOnce(
      apiError(500, "Server Error", "Something broke")
    );

    renderView({ api, claimToken: "claim-tok-live" });
    fireEvent.click(await screen.findByRole("button", { name: /claim table/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't claim the table");
    expect(alert.textContent).not.toMatch(/expired/i);
    expect(screen.getByRole("button", { name: /claim table/i })).toBeDefined();
  });

  it("treats a claim link that matches no alert (404) as spent", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockResolvedValueOnce(BASE_NOTIFIED);
    api.publicVenue.claimSlotAlert.mockRejectedValueOnce(
      apiError(404, "Not Found", "Slot alert not found")
    );

    renderView({ api, claimToken: "claim-tok-truncated" });
    fireEvent.click(await screen.findByRole("button", { name: /claim table/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/expired/i);
    expect(screen.queryByRole("button", { name: /claim table/i })).toBeNull();
  });

  it("calls onClaimed when claiming an active offer succeeds", async () => {
    const api = makeApi();
    const onClaimed = vi.fn();
    const claimResult = {
      alertId: "alert-1",
      date: "2099-07-18",
      partySize: 2,
      expiresAt: "2099-07-18T12:15:00.000Z",
      sessionId: "sess-1",
      hold: { id: "hold-1" },
    };
    api.publicVenue.slotAlertStatus.mockResolvedValueOnce(BASE_NOTIFIED);
    api.publicVenue.claimSlotAlert.mockResolvedValueOnce(claimResult);

    renderView({ api, claimToken: "claim-tok-ok", onClaimed });
    fireEvent.click(await screen.findByRole("button", { name: /claim table/i }));

    await waitFor(() => expect(onClaimed).toHaveBeenCalledWith(claimResult));
  });

  it("shows terminal status cleanly with no retry when reopening a cancelled or declined link", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockResolvedValueOnce({
      ...BASE_WAITING,
      status: "CANCELLED",
      declinedAt: "2026-12-20T12:05:00.000Z",
    });

    renderView({ api });

    expect(await screen.findByRole("heading", { name: /offer declined/i })).toBeDefined();
    expect(screen.queryByRole("button", { name: /cancel request/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /decline offer/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  it("shows transient error with retry button on 500 status failure", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockRejectedValueOnce(
      apiError(500, "Server Error", "Something broke")
    );

    renderView({ api });

    expect(
      await screen.findByRole("heading", { name: /couldn't load your request/i })
    ).toBeDefined();
    expect(screen.getByRole("button", { name: /retry/i })).toBeDefined();
  });

  it("goes on loading when the guest tries again while still offline (#14431)", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockReturnValueOnce(new Promise(() => {}));
    renderView({ api });
    const retry = await screen.findByRole("button", { name: /retry/i });
    onlineManager.setOnline(false);
    try {
      fireEvent.click(retry);
      expect(await screen.findByRole("heading", { name: /loading/i })).toBeDefined();
    } finally {
      act(() => onlineManager.setOnline(true));
    }
    await waitFor(() => expect(api.publicVenue.slotAlertStatus).toHaveBeenCalledTimes(2));
  });

  it.each([
    ["keeps a loaded offer when a refresh fails for a moment", 503, true],
    ["drops a loaded offer once its link is gone", 404, false],
  ])("%s (#14431)", async (_label, status, kept) => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus
      .mockResolvedValueOnce(BASE_NOTIFIED)
      .mockRejectedValueOnce(apiError(status, "Failed", "Failed"));
    const { refresh } = renderView({ api, claimToken: "claim-tok-1" });
    await screen.findByRole("button", { name: /claim/i });

    await refresh();

    expect(screen.queryByRole("button", { name: /claim/i }) !== null).toBe(kept);
  });

  it("offers a retry, not an invalid link, when the server is too busy (#14431)", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockRejectedValueOnce(
      apiError(429, "Too Many Requests", "Slow down")
    );

    renderView({ api });

    expect(await screen.findByRole("button", { name: /retry/i })).toBeDefined();
    expect(screen.queryByRole("heading", { name: /invalid or missing link/i })).toBeNull();
  });

  it("shows invalid link without retry on 403/404 status response", async () => {
    const api = makeApi();
    api.publicVenue.slotAlertStatus.mockRejectedValueOnce(
      apiError(403, "Forbidden", "Missing or invalid manage token.")
    );

    renderView({ api });

    expect(await screen.findByRole("heading", { name: /invalid or missing link/i })).toBeDefined();
    expect(screen.queryByRole("button", { name: /retry|try again/i })).toBeNull();
  });
});
