import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { useReturnFocus } from "./useReturnFocus";

describe("useReturnFocus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("captures document.activeElement when open transitions to true", () => {
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.focus();
    expect(document.activeElement).toBe(button);

    const { rerender } = renderHook(({ open }) => useReturnFocus(open), {
      initialProps: { open: false },
    });

    act(() => {
      rerender({ open: true });
    });

    // Move focus away (simulating overlay taking focus)
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    expect(document.activeElement).toBe(other);

    // Close — should schedule restore
    act(() => {
      rerender({ open: false });
    });

    act(() => {
      vi.runAllTimers();
    });

    expect(document.activeElement).toBe(button);

    document.body.removeChild(button);
    document.body.removeChild(other);
  });

  it("restores focus to captured trigger when open transitions to false", () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Open";
    document.body.appendChild(trigger);
    trigger.focus();

    const { rerender } = renderHook(({ open }) => useReturnFocus(open), {
      initialProps: { open: false },
    });

    // Open — captures trigger
    act(() => {
      rerender({ open: true });
    });

    // Close — restores to trigger after rAF
    act(() => {
      rerender({ open: false });
    });
    act(() => {
      vi.runAllTimers();
    });

    expect(document.activeElement).toBe(trigger);

    document.body.removeChild(trigger);
  });

  it("does not restore focus when trigger was not focusable (null activeElement)", () => {
    // Ensure no focused element
    if (document.activeElement && document.activeElement !== document.body) {
      (document.activeElement as HTMLElement).blur();
    }

    const { rerender } = renderHook(({ open }) => useReturnFocus(open), {
      initialProps: { open: false },
    });

    act(() => {
      rerender({ open: true });
    });
    act(() => {
      rerender({ open: false });
    });
    act(() => {
      vi.runAllTimers();
    });

    // Should not throw — focus stays on body
    expect(document.activeElement).toBe(document.body);
  });

  it("restores focus to the captured trigger on unmount while still open", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    const { rerender, unmount } = renderHook(({ open }) => useReturnFocus(open), {
      initialProps: { open: false },
    });

    act(() => {
      rerender({ open: true });
    });

    // Move focus away (simulating the trapped panel taking focus)
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();

    // Unmount while still open — should not throw, and should restore focus
    expect(() => {
      act(() => {
        unmount();
      });
      act(() => {
        vi.runAllTimers();
      });
    }).not.toThrow();

    expect(document.activeElement).toBe(trigger);

    document.body.removeChild(trigger);
    document.body.removeChild(other);
  });

  it("clears the captured trigger after restoring focus", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    const { rerender } = renderHook(({ open }) => useReturnFocus(open), {
      initialProps: { open: false },
    });

    // First open/close cycle
    act(() => rerender({ open: true }));
    act(() => rerender({ open: false }));
    act(() => vi.runAllTimers());

    expect(document.activeElement).toBe(trigger);

    // Move focus away; open/close again without re-focusing trigger
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();

    act(() => rerender({ open: true }));
    act(() => rerender({ open: false }));
    act(() => vi.runAllTimers());

    // Second cycle: trigger was `other` this time
    expect(document.activeElement).toBe(other);

    document.body.removeChild(trigger);
    document.body.removeChild(other);
  });

  it("skips the restore once when the caller hands focus onward (skipRestore)", () => {
    const trigger = document.createElement("button");
    const next = document.createElement("button");
    document.body.append(trigger, next);
    trigger.focus();

    const { result, rerender } = renderHook(({ open }) => useReturnFocus(open), {
      initialProps: { open: false },
    });

    act(() => rerender({ open: true }));
    // Tab out of a menu: the browser moves focus on, the hook must not yank it back.
    act(() => result.current());
    next.focus();
    act(() => rerender({ open: false }));
    act(() => vi.runAllTimers());

    expect(document.activeElement).toBe(next);

    // The skip is single-use: the next cycle restores as usual.
    trigger.focus();
    act(() => rerender({ open: true }));
    next.focus();
    act(() => rerender({ open: false }));
    act(() => vi.runAllTimers());

    expect(document.activeElement).toBe(trigger);

    document.body.removeChild(trigger);
    document.body.removeChild(next);
  });

  it("does not steal focus back when preserveMovedFocus is true and focus moved after close before rAF fires", () => {
    const trigger = document.createElement("button");
    const inside = document.createElement("button");
    const next = document.createElement("button");
    document.body.append(trigger, inside, next);
    trigger.focus();

    const { rerender } = renderHook(
      ({ open }) => useReturnFocus(open, { preserveMovedFocus: true }),
      { initialProps: { open: false } }
    );

    act(() => rerender({ open: true }));
    inside.focus();
    act(() => rerender({ open: false }));

    // Focus moves onward before the deferred rAF restore executes.
    next.focus();
    act(() => vi.runAllTimers());

    expect(document.activeElement).toBe(next);

    document.body.removeChild(trigger);
    document.body.removeChild(inside);
    document.body.removeChild(next);
  });

  it("still restores focus unconditionally by default when preserveMovedFocus is omitted", () => {
    const trigger = document.createElement("button");
    const inside = document.createElement("button");
    const next = document.createElement("button");
    document.body.append(trigger, inside, next);
    trigger.focus();

    const { rerender } = renderHook(({ open }) => useReturnFocus(open), {
      initialProps: { open: false },
    });

    act(() => rerender({ open: true }));
    inside.focus();
    act(() => rerender({ open: false }));
    next.focus();
    act(() => vi.runAllTimers());

    expect(document.activeElement).toBe(trigger);

    document.body.removeChild(trigger);
    document.body.removeChild(inside);
    document.body.removeChild(next);
  });
});
