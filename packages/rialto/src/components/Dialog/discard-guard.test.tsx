/** ADR-100: a dirty Dialog or Drawer asks before Escape or the backdrop closes it. */
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dialog } from "./Dialog";
import { Drawer } from "../Drawer/Drawer";

describe.each([
  ["Dialog", Dialog],
  ["Drawer", Drawer],
])("%s with a form in it", (_name, Surface) => {
  const setup = (hasUnsavedChanges: boolean | undefined) => {
    const onClose = vi.fn();
    render(
      <Surface open onClose={onClose} title="New booking" hasUnsavedChanges={hasUnsavedChanges}>
        <input aria-label="Name" />
      </Surface>
    );
    return { onClose, user: userEvent.setup() };
  };
  const backdrop = () => document.querySelector('[class*="overlay"]')!;
  const question = () => screen.queryByRole("alertdialog", { name: "Discard your changes?" });

  it.each([undefined, false])("closes at once when nothing would be lost (%s)", async (dirty) => {
    const { onClose, user } = setup(dirty);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    expect(question()).toBeNull();
  });

  it.each([
    ["Escape", () => userEvent.keyboard("{Escape}")],
    ["the backdrop", async () => fireEvent.click(backdrop())],
  ])("asks on %s, and keeps the form when asked to", async (_way, press) => {
    const { onClose, user } = setup(true);
    await press();
    expect(question()).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(question()).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
  });

  it("starts on the safe answer, and a second Escape takes it", async () => {
    const { onClose, user } = setup(true);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(question()).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes once the user says to discard", async () => {
    const { onClose, user } = setup(true);
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("does not ask for the close button, which is pressed on purpose", async () => {
    const { onClose, user } = setup(true);
    await user.click(screen.getByRole("button", { name: /^Close/ }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(question()).toBeNull();
  });

  it("does not ask again when it is reopened", async () => {
    const user = userEvent.setup();
    function Form() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button onClick={() => setOpen(!open)}>Toggle</button>
          <Surface open={open} onClose={() => setOpen(false)} title="New booking" hasUnsavedChanges>
            <input aria-label="Name" />
          </Surface>
        </>
      );
    }
    render(<Form />);
    await user.keyboard("{Escape}");
    fireEvent.click(screen.getByText("Toggle"));
    await waitFor(() => expect(question()).toBeNull());
    fireEvent.click(screen.getByText("Toggle"));
    expect(screen.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
    expect(question()).toBeNull();
  });
});
