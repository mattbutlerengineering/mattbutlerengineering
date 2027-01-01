import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { describe, expect, it, vi } from "vitest";
import type { Guest } from "@mbe/types";
import { GuestDrawer } from "./GuestDrawer.js";

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null }),
}));
vi.mock("./GuestCard.js", () => ({ GuestCard: () => null }));

const guest: Guest = {
  id: "g1",
  name: "Ada Lovelace",
  email: "ada@example.com",
  phone: null,
  visitCount: 5,
  notes: null,
  tags: [],
  dietaryRestrictions: [],
  lastVisit: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  venueId: "venue-1",
  lifetimeSpend: null,
  noShowCount: 0,
  riskScore: "standard",
  communicationPreference: "both",
  staffNotes: [],
};

describe("GuestDrawer while an edit saves (#14981)", () => {
  it("stays open until the save answers, and shows why it failed", async () => {
    let fail: (reason: Error) => void = () => {};
    const onSave = vi.fn(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <GuestDrawer
          guest={guest}
          open
          onClose={onClose}
          onSave={onSave}
          guestReservations={[]}
          isLoadingHistory={false}
        />
      </ToastProvider>
    );
    await user.click(screen.getByRole("button", { name: "Edit Guest" }));
    await user.type(screen.getByRole("textbox", { name: /notes/i }), "Severe nut allergy");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const saving = screen.getByRole("button", { name: "Saving..." });
    expect(saving).toHaveAttribute("aria-disabled", "true");
    expect(saving).toHaveFocus();
    await user.click(saving);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.keyboard("{Escape}");
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: /notes/i })).toHaveValue("Severe nut allergy");

    await act(async () => fail(new Error("boom")));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    // The note is still unsaved, so Escape asks before it throws it away (ADR-100).
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps a change made while saving, ready for the next save (#14986)", async () => {
    let answer: () => void = () => {};
    const onSave = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <GuestDrawer
          guest={guest}
          open
          onClose={vi.fn()}
          onSave={onSave}
          guestReservations={[]}
          isLoadingHistory={false}
        />
      </ToastProvider>
    );
    await user.click(screen.getByRole("button", { name: "Edit Guest" }));
    await user.type(screen.getByRole("textbox", { name: /notes/i }), "Window seat");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(screen.getByRole("checkbox", { name: /^nut/i }));
    await user.type(screen.getByRole("textbox", { name: /notes/i }), ", quiet");
    await act(async () => answer());

    expect(screen.getByRole("checkbox", { name: /^nut/i })).toBeChecked();
    expect(screen.getByRole("textbox", { name: /notes/i })).toHaveValue("Window seat, quiet");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenLastCalledWith(
      "g1",
      expect.objectContaining({ notes: "Window seat, quiet", dietaryRestrictions: ["nut-free"] })
    );
    await act(async () => answer());
    expect(screen.getByRole("button", { name: "Edit Guest" })).toBeInTheDocument();
  });
});
