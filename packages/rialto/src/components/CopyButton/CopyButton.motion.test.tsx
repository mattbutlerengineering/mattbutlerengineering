import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../../test/match-media";
import { recordedTransitions } from "../../test/record-motion";
import { CopyButton } from "./CopyButton";

stubMatchMedia([]);

vi.mock("framer-motion", async () =>
  (await import("../../test/record-motion")).recordingFramerMotion()
);

function mockClipboard() {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn(async () => {}) },
  });
}

describe("CopyButton motion", () => {
  afterEach(() => {
    act(() => setMatchingMedia([]));
    vi.restoreAllMocks();
  });

  it("uses animated precision transitions via useMotionPreset under full motion", async () => {
    setMatchingMedia([]);
    mockClipboard();
    const { container } = render(<CopyButton value="RES-4821" />);

    const initialTransitions = recordedTransitions(container) as Array<Record<string, unknown>>;
    expect(initialTransitions.length).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.click(screen.getByRole("button"));
    });
    await waitFor(() =>
      expect(screen.getByRole("button")).toHaveAttribute("data-status", "copied")
    );

    const copiedTransitions = recordedTransitions(container) as Array<Record<string, unknown>>;
    expect(copiedTransitions.length).toBeGreaterThan(0);
    // Ensure motion is not collapsed to duration: 0 under full motion.
    expect(copiedTransitions.some((t) => typeof t.duration === "number" && t.duration > 0)).toBe(
      true
    );
  });

  it("swaps immediately and disables motion under prefers-reduced-motion", async () => {
    setMatchingMedia([PREFERS_REDUCED_MOTION]);
    mockClipboard();
    const { container } = render(<CopyButton value="RES-4821" />);

    const swap = container.querySelector("[data-reduced-motion]");
    expect(swap).toHaveAttribute("data-reduced-motion", "true");

    await act(async () => {
      fireEvent.click(screen.getByRole("button"));
    });
    await waitFor(() =>
      expect(screen.getByRole("button")).toHaveAttribute("data-status", "copied")
    );

    const transitions = recordedTransitions(container) as Array<Record<string, unknown>>;
    for (const t of transitions) {
      expect(t).toEqual({ duration: 0 });
    }
  });
});
