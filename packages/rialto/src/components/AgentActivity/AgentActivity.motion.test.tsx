import { describe, it, expect, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../../test/match-media";
import { recordedTransitions } from "../../test/record-motion";
import { AgentActivity, type AgentActivityStep } from "./AgentActivity";

stubMatchMedia([]);

vi.mock("framer-motion", async () =>
  (await import("../../test/record-motion")).recordingFramerMotion()
);

const runningStep: AgentActivityStep = {
  id: "1",
  label: "Checking tables",
  status: "running",
};
const doneStep: AgentActivityStep = {
  id: "1",
  label: "Checked tables",
  status: "done",
};

describe("AgentActivity motion", () => {
  it("records precision transitions for list reveal under full motion", () => {
    setMatchingMedia([]);
    const { container } = render(<AgentActivity steps={[runningStep]} />);
    const transitions = recordedTransitions(container) as Array<Record<string, unknown>>;
    expect(transitions.length).toBeGreaterThan(0);
    expect(container.querySelector("[data-reduced-motion]")).toBeNull();
  });

  it("flags reduced motion and stops animations when prefers-reduced-motion matches", () => {
    setMatchingMedia([]);
    const { container, rerender } = render(<AgentActivity steps={[doneStep]} />);
    act(() => {
      setMatchingMedia([PREFERS_REDUCED_MOTION]);
    });
    rerender(<AgentActivity steps={[doneStep]} />);
    expect(container.firstElementChild).toHaveAttribute("data-reduced-motion", "true");
  });
});
