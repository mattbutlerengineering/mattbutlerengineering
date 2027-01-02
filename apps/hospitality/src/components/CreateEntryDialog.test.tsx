import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Input } from "@mattbutlerengineering/rialto";
import { CreateEntryDialog } from "./CreateEntryDialog.js";

describe("CreateEntryDialog (ADR-107)", () => {
  it("opens a named dialog and puts Cancel before the primary submit", () => {
    render(
      <CreateEntryDialog
        open
        title="Add to waitlist"
        cancelLabel="Cancel"
        submitLabel="Add to Waitlist"
        hasUnsavedChanges={false}
        onClose={() => undefined}
        onSubmit={() => undefined}
      >
        <Input label="Guest Name" />
      </CreateEntryDialog>
    );

    const dialog = screen.getByRole("dialog", { name: "Add to waitlist" });
    expect(dialog).toBeInTheDocument();
    const buttons = screen.getAllByRole("button").filter((button) => {
      const name = button.textContent ?? "";
      return name === "Cancel" || name === "Add to Waitlist";
    });
    expect(buttons.map((button) => button.textContent)).toEqual(["Cancel", "Add to Waitlist"]);
  });

  it("submits the form from the primary button and from Enter in a field", () => {
    const onSubmit = vi.fn();
    render(
      <CreateEntryDialog
        open
        title="New menu"
        cancelLabel="Cancel"
        submitLabel="Create menu"
        hasUnsavedChanges={false}
        onClose={() => undefined}
        onSubmit={onSubmit}
      >
        <Input label="Name" />
      </CreateEntryDialog>
    );

    fireEvent.click(screen.getByRole("button", { name: "Create menu" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);

    fireEvent.submit(screen.getByRole("dialog", { name: "New menu" }).querySelector("form")!);
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("asks before Escape discards typed input", () => {
    const onClose = vi.fn();
    render(
      <CreateEntryDialog
        open
        title="Add to waitlist"
        cancelLabel="Cancel"
        submitLabel="Add to Waitlist"
        hasUnsavedChanges
        onClose={onClose}
        onSubmit={() => undefined}
      >
        <Input label="Guest Name" defaultValue="Rivera" />
      </CreateEntryDialog>
    );

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Add to waitlist" }), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("closes from Cancel without asking", () => {
    const onClose = vi.fn();
    render(
      <CreateEntryDialog
        open
        title="Add to waitlist"
        cancelLabel="Cancel"
        submitLabel="Add to Waitlist"
        hasUnsavedChanges
        onClose={onClose}
        onSubmit={() => undefined}
      >
        <Input label="Guest Name" defaultValue="Rivera" />
      </CreateEntryDialog>
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
