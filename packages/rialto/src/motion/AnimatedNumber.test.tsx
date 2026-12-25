import { StrictMode } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { AnimatedNumber } from "./AnimatedNumber";
import styles from "./AnimatedNumber.module.css";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../test/match-media";

stubMatchMedia([]);

describe("AnimatedNumber", () => {
  afterEach(() => act(() => setMatchingMedia([])));

  it("renders a single accessible text node and aria-hidden visual digits across updates", async () => {
    const { rerender } = render(<AnimatedNumber value={9} data-testid="num" />);
    const root = screen.getByTestId("num");
    expect(root.querySelector(`.${styles.srOnly}`)).toHaveTextContent("9");
    expect(root.querySelector("[aria-hidden='true']")).toHaveTextContent("9");

    rerender(<AnimatedNumber value={48} data-testid="num" />);
    expect(root.querySelector(`.${styles.srOnly}`)).toHaveTextContent("48");
    await waitFor(() => expect(root.querySelector("[aria-hidden='true']")).toHaveTextContent("48"));

    rerender(<AnimatedNumber value={7} data-testid="num" />);
    expect(root.querySelector(`.${styles.srOnly}`)).toHaveTextContent("7");
    await waitFor(() => expect(root.querySelector("[aria-hidden='true']")).toHaveTextContent("7"));
  });

  it("updates cleanly on decrement under StrictMode", async () => {
    const { rerender } = render(
      <StrictMode>
        <AnimatedNumber value={48} data-testid="num" />
      </StrictMode>
    );
    expect(screen.getByTestId("num").querySelector(`.${styles.srOnly}`)).toHaveTextContent("48");

    rerender(
      <StrictMode>
        <AnimatedNumber value={42} data-testid="num" />
      </StrictMode>
    );
    expect(screen.getByTestId("num").querySelector(`.${styles.srOnly}`)).toHaveTextContent("42");
    await waitFor(() =>
      expect(screen.getByTestId("num").querySelector("[aria-hidden='true']")).toHaveTextContent(
        "42"
      )
    );
  });

  it("supports custom formatting", () => {
    render(<AnimatedNumber value={1250} format={(v) => `${v.toLocaleString("en-US")} covers`} />);
    expect(screen.getByText("1,250 covers")).toBeInTheDocument();
  });

  it("renders statically without motion slot wrappers under reduced motion", () => {
    setMatchingMedia([PREFERS_REDUCED_MOTION]);
    render(<AnimatedNumber value={19} data-testid="num" />);
    const root = screen.getByTestId("num");
    expect(root).toHaveAttribute("data-reduced-motion", "true");
    expect(screen.getByText("19")).toBeInTheDocument();
    expect(root.querySelector("[aria-hidden='true'] > span")?.className).not.toContain("slot");
  });

  it("normalizes non-finite values instead of rendering NaN or Infinity", () => {
    render(<AnimatedNumber value={Number.NaN} data-testid="nan-num" />);
    expect(screen.getByTestId("nan-num").querySelector(`.${styles.srOnly}`)).toHaveTextContent("0");
    render(<AnimatedNumber value={Number.POSITIVE_INFINITY} data-testid="inf-num" />);
    expect(screen.getByTestId("inf-num").querySelector(`.${styles.srOnly}`)).toHaveTextContent("0");
  });
});
