import { describe, it, expect, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Table, WaitlistEntry } from "@mbe/types";
import { SeatDialog } from "./SeatDialog.js";
import type { NotifyOutcome } from "./useTextGuest.js";

const entry = {
  id: "w1",
  guestName: "Maya",
  partySize: 4,
  status: "waiting",
  guestPhone: "+1 (555) 123-4567",
} as WaitlistEntry;
const table = { id: "t12", name: "Table 12", tableNumber: "T12" } as Table;

function setup(over: Partial<React.ComponentProps<typeof SeatDialog>> = {}) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  render(
    <SeatDialog
      entry={entry}
      table={table}
      isSeating={false}
      isStale={false}
      onConfirm={onConfirm}
      onClose={onClose}
      {...over}
    />
  );
  return { onConfirm, onClose };
}

describe("SeatDialog", () => {
  it("names the party, size and table in its title", () => {
    setup();
    expect(
      screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T12" })
    ).toBeInTheDocument();
  });

  it("confirms with Seat now", async () => {
    const { onConfirm } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("cancels", async () => {
    const { onClose } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables Seat now while seating so a double tap sends nothing", async () => {
    const { onConfirm } = setup({ isSeating: true });
    await userEvent.click(screen.getByRole("button", { name: "Seating…" }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("warns that the plan may be out of date when the live feed is down", () => {
    setup({ isStale: true });
    expect(screen.getByText(/may be out of date/i)).toBeInTheDocument();
  });

  it("shows no warning when live", () => {
    setup();
    expect(screen.queryByText(/may be out of date/i)).toBeNull();
  });
});

describe("SeatDialog: text them first", () => {
  const sent: NotifyOutcome = { kind: "sent" };

  it("offers no text action when the page does not wire one", () => {
    setup();
    expect(screen.queryByRole("button", { name: "Text them first" })).toBeNull();
  });

  it("offers it only for a waiting party", () => {
    setup({
      entry: { ...entry, status: "notified" },
      onTextFirst: vi.fn(async () => sent),
    });
    expect(screen.queryByRole("button", { name: "Text them first" })).toBeNull();
    expect(screen.getByRole("button", { name: "Seat now" })).toBeEnabled();
  });

  it("never texts when Seat now is chosen", async () => {
    const onTextFirst = vi.fn(async () => sent);
    const { onConfirm } = setup({ onTextFirst });
    await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onTextFirst).not.toHaveBeenCalled();
  });

  it("asks first: choosing the action sends nothing", async () => {
    const onTextFirst = vi.fn(async () => sent);
    setup({ onTextFirst });
    await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
    expect(onTextFirst).not.toHaveBeenCalled();
    expect(
      screen.getByText("Text Maya that a table is ready? They have 5 minutes to claim it.")
    ).toBeInTheDocument();
  });

  it("texts once on confirm even when the button is activated twice", async () => {
    let resolve: (outcome: NotifyOutcome) => void = () => {};
    const onTextFirst = vi.fn(
      () =>
        new Promise<NotifyOutcome>((r) => {
          resolve = r;
        })
    );
    setup({ onTextFirst });
    await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
    const send = screen.getByRole("button", { name: "Send text" });
    await userEvent.dblClick(send);
    expect(onTextFirst).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve(sent);
    });
  });

  it("closes after a sent text", async () => {
    const onTextFirst = vi.fn(async () => sent);
    const { onClose } = setup({ onTextFirst });
    await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
    await userEvent.click(screen.getByRole("button", { name: "Send text" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("stays open and retryable when the text fails", async () => {
    const onTextFirst = vi
      .fn<() => Promise<NotifyOutcome>>()
      .mockResolvedValueOnce({ kind: "failed", detail: "Check your connection." })
      .mockResolvedValueOnce(sent);
    const { onClose } = setup({ onTextFirst });
    await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
    await userEvent.click(screen.getByRole("button", { name: "Send text" }));
    expect(await screen.findByText(/Maya was not texted\. Check your connection\./)).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Send text" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onTextFirst).toHaveBeenCalledTimes(2);
  });

  it("says Already texted when another host got there first", async () => {
    const onTextFirst = vi.fn(async (): Promise<NotifyOutcome> => ({ kind: "already-texted" }));
    const { onClose } = setup({ onTextFirst });
    await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
    await userEvent.click(screen.getByRole("button", { name: "Send text" }));
    expect(await screen.findByText("Already texted")).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says the party is no longer waiting when it already left the list", async () => {
    const onTextFirst = vi.fn(async (): Promise<NotifyOutcome> => ({ kind: "gone" }));
    setup({ onTextFirst });
    await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
    await userEvent.click(screen.getByRole("button", { name: "Send text" }));
    expect(await screen.findByText("Maya is no longer waiting.")).toBeVisible();
  });

  it("disables the action with a reason when there is no usable phone", async () => {
    const onTextFirst = vi.fn(async () => sent);
    setup({ entry: { ...entry, guestPhone: "12" }, onTextFirst });
    const action = screen.getByRole("button", { name: "Text them first" });
    expect(action).toBeDisabled();
    expect(action).toHaveAccessibleDescription("Maya has no phone number to text.");
    expect(screen.getByRole("button", { name: "Seat now" })).toBeEnabled();
  });
});
