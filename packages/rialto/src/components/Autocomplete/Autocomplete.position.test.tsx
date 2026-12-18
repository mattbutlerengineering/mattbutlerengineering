/**
 * Autocomplete suggestions share Combobox's listbox. On a plain page they must
 * flip above the field when there is no room below, and follow a scroll.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Autocomplete } from "./Autocomplete";

window.HTMLElement.prototype.scrollIntoView = vi.fn();

const options = [
  { value: "apple", label: "Apple" },
  { value: "apricot", label: "Apricot" },
  { value: "banana", label: "Banana" },
];

const VIEWPORT_HEIGHT = 800;

function rectAt(top: number, height = 40): DOMRect {
  return {
    top,
    bottom: top + height,
    left: 16,
    right: 216,
    width: 200,
    height,
    x: 16,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

async function openAt(top: number) {
  const user = userEvent.setup();
  render(<Autocomplete label="Fruit" options={options} />);
  const input = screen.getByRole("combobox");
  const field = input.parentElement as HTMLElement;
  vi.spyOn(field, "getBoundingClientRect").mockReturnValue(rectAt(top));
  await user.type(input, "a");
  return { field, list: screen.getByRole("listbox") };
}

describe("Autocomplete viewport positioning", () => {
  let scrollHeight: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(VIEWPORT_HEIGHT);
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(375);
    scrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get: () => 400,
    });
  });

  afterEach(() => {
    if (scrollHeight) Object.defineProperty(HTMLElement.prototype, "scrollHeight", scrollHeight);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight;
    vi.restoreAllMocks();
  });

  it("opens below the field when there is room", async () => {
    const { list } = await openAt(100);
    expect(list.style.top).toBe("144px");
    expect(list.style.bottom).toBe("auto");
    expect(list.className).toMatch(/floating/);
  });

  it("flips above the field when the field is near the bottom of a 375x800 viewport", async () => {
    const { list } = await openAt(720);
    expect(list.style.top).toBe("auto");
    expect(list.style.bottom).toBe("84px");
  });

  it("repositions when the page scrolls the field", async () => {
    const { field, list } = await openAt(100);
    expect(list.style.top).toBe("144px");
    vi.spyOn(field, "getBoundingClientRect").mockReturnValue(rectAt(720));
    fireEvent.scroll(window);
    expect(list.style.bottom).toBe("84px");
    expect(list.style.top).toBe("auto");
  });
});
