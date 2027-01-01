import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ConfirmButton } from "./ConfirmButton.js";

// A file of its own: framer-motion reads the motion setting once, and every other test reduces it.
it("acts once, however often the answer is pressed while the question fades out", () => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList
  );
  const onConfirm = vi.fn();
  render(
    <ConfirmButton
      ask={{
        title: "Delete the patio set?",
        description: "Staff can no longer book it.",
        confirmLabel: "Delete set",
        keepLabel: "Keep set",
      }}
      onConfirm={onConfirm}
    >
      Delete
    </ConfirmButton>
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  const answer = screen.getByRole("button", { name: "Delete set" });
  fireEvent.click(answer);
  expect(answer).toBeInTheDocument();
  fireEvent.click(answer);
  expect(onConfirm).toHaveBeenCalledOnce();
});
