import { render, screen } from "@testing-library/react";
import { AnimatedNumber } from "./AnimatedNumber";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../test/match-media";

stubMatchMedia([]);

describe("AnimatedNumber", () => {
  afterEach(() => setMatchingMedia([]));

  it("renders a single accessible text node and updates when value changes", () => {
    const { rerender } = render(<AnimatedNumber value={42} />);
    expect(screen.getByText("42")).toBeInTheDocument();

    rerender(<AnimatedNumber value={48} />);
    expect(screen.getByText("48")).toBeInTheDocument();
  });

  it("supports custom formatting", () => {
    render(<AnimatedNumber value={1250} format={(v) => `${v.toLocaleString("en-US")} covers`} />);
    expect(screen.getByText("1,250 covers")).toBeInTheDocument();
  });

  it("renders statically without motion wrappers under reduced motion", () => {
    setMatchingMedia([PREFERS_REDUCED_MOTION]);
    render(<AnimatedNumber value={19} data-testid="num" />);
    expect(screen.getByTestId("num")).toHaveAttribute("data-reduced-motion", "true");
    expect(screen.getByText("19")).toBeInTheDocument();
  });
});
