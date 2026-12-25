import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  ChatHighlightProvider,
  useChatHighlight,
  useSetChatHighlight,
} from "./ChatHighlightContext.js";

function Probe() {
  const highlight = useChatHighlight();
  const setHighlight = useSetChatHighlight();
  return (
    <div>
      <span data-testid="current">{highlight ? `${highlight.kind}:${highlight.id}` : "none"}</span>
      <button type="button" onClick={() => setHighlight({ kind: "reservation", id: "r1" })}>
        highlight
      </button>
      <button type="button" onClick={() => setHighlight(null)}>
        clear
      </button>
    </div>
  );
}

describe("ChatHighlightContext", () => {
  it("defaults safely outside a provider", () => {
    render(<Probe />);
    expect(screen.getByTestId("current")).toHaveTextContent("none");
    fireEvent.click(screen.getByRole("button", { name: "highlight" }));
    expect(screen.getByTestId("current")).toHaveTextContent("none");
  });

  it("shares the hovered record reference and clears it", () => {
    render(
      <ChatHighlightProvider>
        <Probe />
      </ChatHighlightProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "highlight" }));
    expect(screen.getByTestId("current")).toHaveTextContent("reservation:r1");
    fireEvent.click(screen.getByRole("button", { name: "clear" }));
    expect(screen.getByTestId("current")).toHaveTextContent("none");
  });
});
