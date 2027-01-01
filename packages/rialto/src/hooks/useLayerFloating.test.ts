import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useLayerFloating } from "./useLayerFloating";

const FRAME_MS = 16;

describe("useLayerFloating", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** An open panel whose trigger's left edge the test moves. */
  function openPanel() {
    let left = 100;
    const anchor = document.createElement("div");
    const rect = vi.spyOn(anchor, "getBoundingClientRect");
    rect.mockImplementation(() => new DOMRect(left, 0, 50, 20));
    const panel = document.createElement("div");
    const place = (at: DOMRect) => ({ left: `${at.left}px` });
    const { unmount } = renderHook(() =>
      useLayerFloating(true, { current: anchor }, { current: panel }, place)
    );
    const nextFrame = () => vi.advanceTimersByTime(FRAME_MS);
    return { panel, rect, unmount, nextFrame, moveTo: (to: number) => (left = to) };
  }

  // #15586: a dialog's opening animation moves the trigger, with no resize or scroll to say so.
  it("follows a trigger that is still moving when the panel opens", () => {
    const { panel, nextFrame, moveTo } = openPanel();
    expect(panel.style.left).toBe("100px");
    for (const left of [103, 105, 106, 108, 110, 111, 113, 115]) {
      moveTo(left);
      nextFrame();
      nextFrame();
      expect(panel.style.left).toBe(`${left}px`);
    }
  });

  it("stops measuring once the trigger has settled, and when the panel closes", () => {
    const settled = openPanel();
    vi.advanceTimersByTime(1000);
    settled.rect.mockClear();
    vi.advanceTimersByTime(1000);
    expect(settled.rect).not.toHaveBeenCalled();

    const closed = openPanel();
    closed.unmount();
    closed.rect.mockClear();
    vi.advanceTimersByTime(1000);
    expect(closed.rect).not.toHaveBeenCalled();
  });
});
