import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";

const config = vi.hoisted(() => vi.fn());
const mutateAsync = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());

vi.mock("../../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: config,
}));
vi.mock("../../hooks/useAvailability.js", () => ({
  useRevertAvailabilityChange: () => ({ mutateAsync, isPending: false }),
}));
// The stranded-bookings dialog keeps to the venue the refusal came from.
vi.mock("../../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));
import type * as Rialto from "@mattbutlerengineering/rialto";
vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<typeof Rialto>()),
  useToast: () => ({ toast, dismiss: vi.fn() }),
}));

import { StrandedRevertDialog } from "./StrandedRevertDialog.js";
import { UndoChangeButton } from "./UndoChangeButton.js";

const renderPage = () => render(<UndoChangeButton venueId="venue-1" changeId="chg-2" />);

describe("UndoChangeButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    config.mockReturnValue({ data: { version: 7 } });
  });

  it("reverts against the version it read and confirms with a toast", async () => {
    mutateAsync.mockResolvedValue({ version: 8, changeId: "chg-3" });
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        changeId: "chg-2",
        expectedVersion: 7,
      })
    );
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Change undone" }))
    );
  });

  it("explains a change that told guests, in words rather than a code", async () => {
    mutateAsync.mockRejectedValue(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "x",
          code: "guests-notified",
        } as never,
        "POST",
        "/revert"
      )
    );
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          variant: "error",
          title: expect.stringMatching(/told guests/i),
        })
      )
    );
  });

  it("names each stranded booking with a link, outside the alert, when Undo is refused", async () => {
    mutateAsync.mockRejectedValue(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "x",
          code: "stranded-bookings",
          reservations: [
            {
              id: "res-okafor",
              startTime: "2026-10-31T01:30:00.000Z",
              partySize: 4,
              reason: "closed",
              guestName: "Okafor",
              serviceDate: "2026-10-30",
            },
          ],
        } as never,
        "POST",
        "/revert"
      )
    );
    render(
      <main>
        <UndoChangeButton venueId="venue-1" changeId="chg-2" />
        <StrandedRevertDialog />
      </main>
    );

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    const link = await screen.findByRole("link", { name: /Okafor/ });
    expect(link.getAttribute("href")).toMatch(/selected=res-okafor$/);
    expect(link.closest('[role="alert"]')).toBeNull();
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "error" }));
  });

  it("keeps focus on Undo while it is in flight, so closing the list returns to it", async () => {
    const refusal = new ApiClientError(
      {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "x",
        code: "stranded-bookings",
        reservations: [
          {
            id: "res-okafor",
            startTime: "2026-10-31T01:30:00.000Z",
            partySize: 4,
            reason: "closed",
            guestName: "Okafor",
            serviceDate: "2026-10-30",
          },
        ],
      } as never,
      "POST",
      "/revert"
    );
    let reject: (reason: unknown) => void = () => undefined;
    mutateAsync.mockReturnValue(
      new Promise((_, r) => {
        reject = r;
      })
    );
    render(
      <main>
        <UndoChangeButton venueId="venue-1" changeId="chg-2" />
        <StrandedRevertDialog />
      </main>
    );
    const revertButton = screen.getByRole("button", { name: "Undo" });
    revertButton.focus();
    fireEvent.click(revertButton);

    // In flight: it is not pressable again, but it has not gone from the keyboard.
    expect(revertButton).toHaveAttribute("aria-disabled", "true");
    expect(revertButton).not.toBeDisabled();
    expect(revertButton).toHaveFocus();
    fireEvent.click(revertButton);
    expect(mutateAsync).toHaveBeenCalledTimes(1);

    reject(refusal);
    await screen.findByRole("link", { name: /Okafor/ });
    const list = screen.getByRole("dialog", { name: "These bookings would lose their service" });
    fireEvent.click(within(list).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(revertButton).toHaveFocus());
  });

  it("ignores synchronous double-click while reverting an entry", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    mutateAsync.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    renderPage();

    const btn = screen.getByRole("button", { name: "Undo" });
    act(() => {
      btn.click();
      btn.click();
    });

    expect(mutateAsync).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!({ version: 8, changeId: "chg-3" });
    });
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Change undone" }))
    );

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
  });
});
