import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmButton } from "./ConfirmButton.js";

const ask = {
  title: "Delete the patio set?",
  description: "Staff can no longer book it.",
  confirmLabel: "Delete set",
  keepLabel: "Keep set",
};

function setup(props: Partial<React.ComponentProps<typeof ConfirmButton>> = {}) {
  const onConfirm = vi.fn();
  render(
    <ConfirmButton ask={ask} onConfirm={onConfirm} {...props}>
      Delete
    </ConfirmButton>
  );
  return { onConfirm, user: userEvent.setup() };
}

it("does nothing until the question is answered", async () => {
  const { onConfirm, user } = setup();
  await user.click(screen.getByRole("button", { name: "Delete" }));

  expect(screen.getByRole("alertdialog", { name: ask.title })).toHaveTextContent(ask.description);
  expect(onConfirm).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Delete set" }));
  expect(onConfirm).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("keeps the thing when asked to", async () => {
  const { onConfirm, user } = setup();
  await user.click(screen.getByRole("button", { name: "Delete" }));
  await user.click(screen.getByRole("button", { name: "Keep set" }));
  expect(onConfirm).not.toHaveBeenCalled();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("does not ask while it is marked as disabled", async () => {
  const { user } = setup({ "aria-disabled": true });
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

// The action can start by itself behind the question, e.g. a booking that confirms after a reload.
it.each([{ disabled: true }, { "aria-disabled": true }])(
  "takes the question away when the button locks (%o), and does not bring it back",
  (locked) => {
    const onConfirm = vi.fn();
    const button = (props: object) => (
      <ConfirmButton ask={ask} onConfirm={onConfirm} {...props}>
        Delete
      </ConfirmButton>
    );
    const { rerender } = render(button({}));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const confirm = screen.getByRole("button", { name: "Delete set" });
    rerender(button(locked));
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    rerender(button({}));
    expect(screen.queryByRole("button", { name: "Delete set" })).toBeNull();
  }
);
