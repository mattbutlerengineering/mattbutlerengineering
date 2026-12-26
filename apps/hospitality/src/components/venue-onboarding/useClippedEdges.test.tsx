import { describe, it, expect } from "vitest";
import { useRef } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useClippedEdges } from "./useClippedEdges.js";

function Harness() {
  const ref = useRef<HTMLDivElement>(null);
  useClippedEdges(ref);
  return (
    <div ref={ref} data-testid="panel">
      {/* The shape of ChatPanel's log, which is focusable so it can scroll from the keyboard. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div role="group" aria-label="log" tabIndex={0} />
    </div>
  );
}

function sizeLog(sizes: { scrollHeight: number; clientHeight: number; scrollTop: number }) {
  const log = screen.getByRole("group", { name: "log" });
  for (const [key, value] of Object.entries(sizes)) {
    Object.defineProperty(log, key, { configurable: true, value });
  }
  return log;
}

describe("useClippedEdges (#13967)", () => {
  it("marks nothing while the whole log is in view", () => {
    render(<Harness />);
    fireEvent.scroll(sizeLog({ scrollHeight: 200, clientHeight: 200, scrollTop: 0 }));
    const panel = screen.getByTestId("panel");
    expect(panel.hasAttribute("data-clipped-top")).toBe(false);
    expect(panel.hasAttribute("data-clipped-bottom")).toBe(false);
  });

  it("marks the edges that hide content as the log scrolls", () => {
    render(<Harness />);
    const panel = screen.getByTestId("panel");
    fireEvent.scroll(sizeLog({ scrollHeight: 600, clientHeight: 200, scrollTop: 0 }));
    expect(panel.hasAttribute("data-clipped-top")).toBe(false);
    expect(panel.hasAttribute("data-clipped-bottom")).toBe(true);

    fireEvent.scroll(sizeLog({ scrollHeight: 600, clientHeight: 200, scrollTop: 400 }));
    expect(panel.hasAttribute("data-clipped-top")).toBe(true);
    expect(panel.hasAttribute("data-clipped-bottom")).toBe(false);
  });

  it("re-measures when content arrives without a scroll", async () => {
    render(<Harness />);
    const log = sizeLog({ scrollHeight: 600, clientHeight: 200, scrollTop: 0 });
    log.append("a long reply");
    await waitFor(() =>
      expect(screen.getByTestId("panel").hasAttribute("data-clipped-bottom")).toBe(true)
    );
  });
});
