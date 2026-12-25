import { act, render, screen } from "@testing-library/react";
import { ContentReveal } from "./ContentReveal";
import styles from "./ContentReveal.module.css";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../test/match-media";

stubMatchMedia([]);

describe("ContentReveal", () => {
  afterEach(() => act(() => setMatchingMedia([])));

  it("renders children with fade reveal class by default under full motion", () => {
    render(<ContentReveal data-testid="reveal">Loaded content</ContentReveal>);
    const el = screen.getByTestId("reveal");
    const revealClass = styles.reveal ?? "";
    const subtleClass = styles.subtle ?? "";
    expect(revealClass).not.toBe("");
    expect(subtleClass).not.toBe("");
    expect(el).toHaveTextContent("Loaded content");
    expect(el).not.toHaveAttribute("data-reduced-motion");
    expect(el).toHaveClass(revealClass);
    expect(el).not.toHaveClass(subtleClass);
  });

  it("applies subtle class under full motion and disables reveal classes under reduced motion", () => {
    const { rerender } = render(
      <ContentReveal variant="subtle" data-testid="reveal">
        Rising content
      </ContentReveal>
    );
    const el = screen.getByTestId("reveal");
    const revealClass = styles.reveal ?? "";
    const subtleClass = styles.subtle ?? "";
    expect(revealClass).not.toBe("");
    expect(subtleClass).not.toBe("");
    expect(el).toHaveClass(revealClass, subtleClass);

    act(() => setMatchingMedia([PREFERS_REDUCED_MOTION]));
    rerender(
      <ContentReveal variant="subtle" data-testid="reveal">
        Instant content
      </ContentReveal>
    );
    expect(el).toHaveTextContent("Instant content");
    expect(el).toHaveAttribute("data-reduced-motion", "true");
    expect(el.className).toBe("");
  });
});
