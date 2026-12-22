import { render, screen } from "@testing-library/react";
import { ContentReveal } from "./ContentReveal";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../test/match-media";

stubMatchMedia([]);

describe("ContentReveal", () => {
  afterEach(() => setMatchingMedia([]));

  it("renders children with fade reveal by default under full motion", () => {
    render(<ContentReveal data-testid="reveal">Loaded content</ContentReveal>);
    const el = screen.getByTestId("reveal");
    expect(el).toHaveTextContent("Loaded content");
    expect(el).not.toHaveAttribute("data-reduced-motion");
  });

  it("supports subtle variant and disables reveal classes under reduced motion", () => {
    setMatchingMedia([PREFERS_REDUCED_MOTION]);
    render(
      <ContentReveal variant="subtle" data-testid="reveal">
        Instant content
      </ContentReveal>
    );
    const el = screen.getByTestId("reveal");
    expect(el).toHaveTextContent("Instant content");
    expect(el).toHaveAttribute("data-reduced-motion", "true");
    expect(el.className).toBe("");
  });
});
