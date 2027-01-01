import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { ConfirmDialog } from "./ConfirmDialog";

// A file of its own: framer-motion reads the motion setting once, and other tests reduce it.
it("takes one answer, however often it is pressed while the dialog fades out", () => {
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
  function Asking() {
    const [open, setOpen] = useState(true);
    return (
      <ConfirmDialog
        open={open}
        title="Delete item?"
        confirmLabel="Delete"
        onConfirm={() => {
          setOpen(false);
          onConfirm();
        }}
        onCancel={() => setOpen(false)}
      />
    );
  }
  render(<Asking />);
  const answer = screen.getByRole("button", { name: "Delete" });
  fireEvent.click(answer);
  expect(answer).toBeInTheDocument();
  fireEvent.click(answer);
  expect(onConfirm).toHaveBeenCalledOnce();
});
