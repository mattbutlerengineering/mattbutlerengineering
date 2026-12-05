/**
 * HoverCard viewport containment: a card centred on a trigger near the left
 * edge of a 375px viewport used to open at a negative x and clip its text.
 * The panel shifts back inside the same 8px margin as Tooltip.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, act, fireEvent } from "@testing-library/react";
import { HoverCard } from "./HoverCard";

const rect = (left: number, width: number): DOMRect =>
  ({
    left,
    top: 200,
    width,
    height: 120,
    right: left + width,
    bottom: 320,
    x: left,
    y: 200,
    toJSON: () => ({}),
  }) as DOMRect;

function mockLayout(viewportWidth: number, cardLeft: number, cardWidth: number) {
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(viewportWidth);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(cardWidth);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement
  ) {
    return rect(this.getAttribute("role") === "dialog" ? cardLeft : 40, cardWidth);
  });
}

async function openCard(placement: "top" | "bottom" = "bottom") {
  vi.useFakeTimers();
  render(
    <HoverCard content={<p>Sector breakdown</p>} openDelay={0} placement={placement}>
      <span>1:25.410</span>
    </HoverCard>
  );
  fireEvent.mouseEnter(screen.getByText("1:25.410").parentElement!);
  await act(async () => {
    vi.advanceTimersByTime(1);
  });
  return screen.getByRole("dialog");
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("HoverCard viewport containment", () => {
  it("shifts right when a bottom card would start left of a 375px viewport", async () => {
    // Live repro: Data Preview card at x=-40, width 240, on a 375px screen.
    mockLayout(375, -40, 240);
    const card = await openCard("bottom");
    expect(Number.parseFloat(card.style.marginLeft)).toBe(48);
  });

  it("shifts right when a top card would start left of the viewport", async () => {
    // Live repro: User Profile card at x=-23.9, width 238.7.
    mockLayout(375, -23.9, 238.7);
    const card = await openCard("top");
    expect(Number.parseFloat(card.style.marginLeft)).toBeCloseTo(31.9, 5);
  });

  it("shifts left when a card would end past the right edge", async () => {
    mockLayout(375, 200, 240);
    const card = await openCard();
    // Clamped start is 375 - 240 - 8 = 127. Shift is 127 - 200.
    expect(Number.parseFloat(card.style.marginLeft)).toBe(-73);
  });

  it("does not move a card that already fits", async () => {
    mockLayout(1280, 400, 240);
    const card = await openCard();
    expect(card.style.marginLeft).toBe("");
  });
});
