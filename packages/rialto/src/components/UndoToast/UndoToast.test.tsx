/**
 * Unit tests for UndoToast: "Agent saved X" with an Undo button and a stated window.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { UndoToast } from "./UndoToast";

const NOW = new Date("2026-12-13T15:30:00.000Z");
const until = (seconds: number) => new Date(NOW.getTime() + seconds * 1000).toISOString();
const clock = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(iso));

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("UndoToast announcements (#11999: the chat list is no longer a live log)", () => {
  it("announces what the agent saved through a status region of its own", () => {
    render(<UndoToast what="Table 4" undoableUntil={until(180)} onUndo={async () => {}} />);
    const saved = screen.getByText("Agent saved Table 4");
    expect(saved.closest('[role="status"]')).not.toBeNull();
  });

  it("announces a save with no Undo too", () => {
    render(<UndoToast what="Table 4" />);
    const saved = screen.getByText("Agent saved Table 4");
    expect(saved.closest('[role="status"]')).not.toBeNull();
  });

  it("announces the window, and each change of state, in a status region", async () => {
    let finish: () => void = () => {};
    const deadline = until(180);
    render(
      <UndoToast
        what="Table 4"
        undoableUntil={deadline}
        onUndo={() => new Promise<void>((resolve) => (finish = resolve))}
      />
    );
    expect(
      screen.getByText(`Undo until ${clock(deadline)}`).closest('[role="status"]')
    ).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByText("Undoing...").closest('[role="status"]')).not.toBeNull();
    finish();
    await flush();
    expect(screen.getByText("Undone").closest('[role="status"]')).not.toBeNull();
  });

  it("puts the Undo button outside the live regions, so it is not read out as status text", () => {
    render(<UndoToast what="Table 4" undoableUntil={until(180)} onUndo={async () => {}} />);
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo.closest('[role="status"]')).toBeNull();
  });
});

describe("UndoToast", () => {
  it("says what the agent saved and when Undo ends", () => {
    const deadline = until(180);
    render(<UndoToast what="Table 4" undoableUntil={deadline} onUndo={async () => {}} />);
    expect(screen.getByText("Agent saved Table 4")).toBeInTheDocument();
    expect(screen.getByText(`Undo until ${clock(deadline)}`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("runs onUndo, shows it working, then that it is undone", async () => {
    let finish: () => void = () => {};
    const onUndo = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(<UndoToast what="Table 4" undoableUntil={until(180)} onUndo={onUndo} />);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Undoing...")).toBeInTheDocument();
    // A second press while it runs does nothing.
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    finish();
    await flush();
    expect(screen.getByText("Undone")).toBeInTheDocument();
  });

  it("says the undo failed and lets staff try again inside the window", async () => {
    const onUndo = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(undefined);
    render(<UndoToast what="Table 4" undoableUntil={until(180)} onUndo={onUndo} />);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await flush();
    expect(screen.getByText("Could not undo. Try again.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await flush();
    expect(onUndo).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Undone")).toBeInTheDocument();
  });

  it("shows no Undo and no promise of one without onUndo", () => {
    render(<UndoToast what="Table 4" undoableUntil={until(180)} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/undo/i)).not.toBeInTheDocument();
  });

  it("shows no Undo and no promise of one without a window", () => {
    render(<UndoToast what="Table 4" onUndo={async () => {}} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/undo/i)).not.toBeInTheDocument();
  });

  it("shows no Undo when the window is already over or not a date", () => {
    const { rerender } = render(
      <UndoToast what="Table 4" undoableUntil={until(-5)} onUndo={async () => {}} />
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(<UndoToast what="Table 4" undoableUntil="soon" onUndo={async () => {}} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("ends the window on time: Undo can no longer run", () => {
    const onUndo = vi.fn(async () => {});
    render(<UndoToast what="Table 4" undoableUntil={until(10)} onUndo={onUndo} />);
    act(() => {
      vi.advanceTimersByTime(10_001);
    });
    expect(screen.getByText("Undo window ended")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Undo" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);
    expect(onUndo).not.toHaveBeenCalled();
  });

  describe("dismissal", () => {
    it("dismisses a toast with no Undo after its duration", () => {
      const onDismiss = vi.fn();
      render(<UndoToast what="Table 4" duration={5000} onDismiss={onDismiss} />);
      act(() => {
        vi.advanceTimersByTime(4999);
      });
      expect(onDismiss).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(2);
      });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it("does not dismiss while Undo is still on offer", () => {
      const onDismiss = vi.fn();
      render(
        <UndoToast
          what="Table 4"
          undoableUntil={until(600)}
          onUndo={async () => {}}
          duration={5000}
          onDismiss={onDismiss}
        />
      );
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(onDismiss).not.toHaveBeenCalled();
    });

    it("dismisses a while after the window ends", () => {
      const onDismiss = vi.fn();
      render(
        <UndoToast
          what="Table 4"
          undoableUntil={until(10)}
          onUndo={async () => {}}
          duration={5000}
          onDismiss={onDismiss}
        />
      );
      act(() => {
        vi.advanceTimersByTime(10_001);
      });
      expect(onDismiss).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it("pauses while hovered and starts again on leave", () => {
      const onDismiss = vi.fn();
      render(<UndoToast what="Table 4" duration={5000} onDismiss={onDismiss} />);
      const group = screen.getByRole("group");
      fireEvent.mouseEnter(group);
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(onDismiss).not.toHaveBeenCalled();
      fireEvent.mouseLeave(group);
      act(() => {
        vi.advanceTimersByTime(5001);
      });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it("never dismisses while focus is inside, and does once it leaves", () => {
      const onDismiss = vi.fn();
      render(
        <>
          <UndoToast
            what="Table 4"
            undoableUntil={until(10)}
            onUndo={async () => {}}
            duration={5000}
            onDismiss={onDismiss}
          />
          <button type="button">Elsewhere</button>
        </>
      );
      const undo = screen.getByRole("button", { name: "Undo" });
      act(() => undo.focus());
      act(() => {
        vi.advanceTimersByTime(120_000);
      });
      expect(onDismiss).not.toHaveBeenCalled();
      act(() => screen.getByRole("button", { name: "Elsewhere" }).focus());
      act(() => {
        vi.advanceTimersByTime(5001);
      });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });
  });
});
