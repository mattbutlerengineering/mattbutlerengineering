import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "./Dialog";

function Harness({ open, returnFocus }: { open: boolean; returnFocus?: boolean }) {
  return (
    <>
      <button type="button">Opener</button>
      <button type="button">Elsewhere</button>
      <Dialog open={open} onClose={() => {}} title="Seat" returnFocus={returnFocus}>
        <p>Body</p>
      </Dialog>
    </>
  );
}

/** Opens from the opener, closes, then has the caller move focus before the restore frame. */
function closeAfterMovingFocus(returnFocus?: boolean) {
  const view = render(<Harness open={false} returnFocus={returnFocus} />);
  screen.getByRole("button", { name: "Opener" }).focus();
  view.rerender(<Harness open returnFocus={returnFocus} />);
  view.rerender(<Harness open={false} returnFocus={returnFocus} />);
  const elsewhere = screen.getByText("Elsewhere");
  elsewhere.focus();
  vi.runAllTimers();
  return elsewhere;
}

describe("Dialog returnFocus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("restores focus to the opener by default", () => {
    closeAfterMovingFocus();
    expect(document.activeElement).toBe(screen.getByText("Opener"));
  });

  it("leaves focus to the caller when returnFocus is false", () => {
    const elsewhere = closeAfterMovingFocus(false);
    expect(document.activeElement).toBe(elsewhere);
  });
});
