import { render, screen } from "@testing-library/react";
import { IconSwap } from "./IconSwap";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../test/match-media";

stubMatchMedia([]);

describe("IconSwap", () => {
  afterEach(() => setMatchingMedia([]));

  it("renders active icon and swaps cleanly when stateKey changes", async () => {
    const { rerender } = render(
      <IconSwap stateKey="copy">
        <span>CopyIcon</span>
      </IconSwap>
    );
    expect(screen.getByText("CopyIcon")).toBeInTheDocument();

    rerender(
      <IconSwap stateKey="copied">
        <span>CheckIcon</span>
      </IconSwap>
    );
    expect(await screen.findByText("CheckIcon")).toBeInTheDocument();
  });

  it("marks reduced motion when prefers-reduced-motion is active", () => {
    setMatchingMedia([PREFERS_REDUCED_MOTION]);
    render(
      <IconSwap stateKey="copy" data-testid="swap">
        <span>CopyIcon</span>
      </IconSwap>
    );
    expect(screen.getByTestId("swap")).toHaveAttribute("data-reduced-motion", "true");
    expect(screen.getByText("CopyIcon")).toBeInTheDocument();
  });
});
