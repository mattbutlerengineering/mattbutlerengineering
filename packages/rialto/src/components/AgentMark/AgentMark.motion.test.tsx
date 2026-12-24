import { describe, it, expect, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../../test/match-media";
import { recordedTransitions } from "../../test/record-motion";
import { AgentMark, type AgentMarkState } from "./AgentMark";

stubMatchMedia([]);

vi.mock("framer-motion", async () =>
  (await import("../../test/record-motion")).recordingFramerMotion()
);

describe("AgentMark motion", () => {
  it("uses subtle transform/opacity transitions when active under full motion", () => {
    setMatchingMedia([]);
    const activeStates: readonly AgentMarkState[] = [
      "thinking",
      "working",
      "streaming",
      "awaiting",
    ];
    for (const state of activeStates) {
      const { container, unmount } = render(<AgentMark state={state} />);
      const transitions = recordedTransitions(container) as Array<Record<string, unknown>>;
      expect(transitions.length).toBeGreaterThan(0);
      const t = transitions[0]!;
      expect(typeof t.duration).toBe("number");
      expect(t.duration as number).toBeGreaterThan(0);
      // Every repeat cycle must stay well under 3 flashes/s (>= 0.5s cycle).
      expect(t.duration as number).toBeGreaterThanOrEqual(0.5);
      // JSON.stringify encodes repeat: Infinity as null, distinguishing looping from finite/static transitions.
      expect("repeat" in t).toBe(true);
      expect(t.repeat).toBeNull();
      unmount();
    }
  });

  it("stops looping immediately when transitioning back to idle or incognito", () => {
    setMatchingMedia([]);
    const { container, rerender } = render(<AgentMark state="thinking" />);
    rerender(<AgentMark state="awaiting" />);
    rerender(<AgentMark state="idle" />);
    const idleTransitions = recordedTransitions(container) as Array<Record<string, unknown>>;
    expect(idleTransitions[0]?.repeat).toBeUndefined();

    rerender(<AgentMark state="incognito" />);
    const incognitoTransitions = recordedTransitions(container) as Array<Record<string, unknown>>;
    expect(incognitoTransitions[0]?.repeat).toBeUndefined();
  });

  it("collapses to instant static transition under prefers-reduced-motion", () => {
    setMatchingMedia([]);
    const { container, rerender } = render(<AgentMark state="thinking" />);
    act(() => {
      setMatchingMedia([PREFERS_REDUCED_MOTION]);
    });
    rerender(<AgentMark state="thinking" />);
    const transitions = recordedTransitions(container) as Array<Record<string, unknown>>;
    expect(transitions[0]).toEqual({ duration: 0 });
  });
});
