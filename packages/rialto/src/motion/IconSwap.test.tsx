import { act, render, screen, waitFor } from "@testing-library/react";
import { IconSwap } from "./IconSwap";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../test/match-media";

stubMatchMedia([]);

describe("IconSwap", () => {
  afterEach(() => act(() => setMatchingMedia([])));

  it("renders active icon, swaps cleanly when stateKey changes, and handles rapid toggling", async () => {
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
    await waitFor(() => expect(screen.queryByText("CopyIcon")).not.toBeInTheDocument());

    rerender(
      <IconSwap stateKey="copy">
        <span>CopyIcon</span>
      </IconSwap>
    );
    expect(await screen.findByText("CopyIcon")).toBeInTheDocument();
  });

  it("marks reduced motion and swaps immediately when prefers-reduced-motion is active", () => {
    setMatchingMedia([PREFERS_REDUCED_MOTION]);
    const { rerender } = render(
      <IconSwap stateKey="copy" data-testid="swap">
        <span>CopyIcon</span>
      </IconSwap>
    );
    expect(screen.getByTestId("swap")).toHaveAttribute("data-reduced-motion", "true");
    expect(screen.getByText("CopyIcon")).toBeInTheDocument();

    rerender(
      <IconSwap stateKey="copied" data-testid="swap">
        <span>CheckIcon</span>
      </IconSwap>
    );
    expect(screen.getByText("CheckIcon")).toBeInTheDocument();
    expect(screen.queryByText("CopyIcon")).not.toBeInTheDocument();
  });
});
