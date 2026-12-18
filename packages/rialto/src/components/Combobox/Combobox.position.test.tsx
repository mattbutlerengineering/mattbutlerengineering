/**
 * Combobox listbox viewport placement on a plain page (no Dialog).
 * The list used to stay `position: absolute; top: 100%`, so a field near the
 * bottom of a phone viewport opened its options past the fold. It must flip
 * and cap the way placeListbox already does inside a Dialog, including when
 * chips make the control taller than a single-line field.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dialog } from "../Dialog/Dialog";
import { RialtoProvider } from "../../providers/RialtoProvider";
import { Combobox } from "./Combobox";

window.HTMLElement.prototype.scrollIntoView = vi.fn();

const options = [
  { value: "apple", label: "Apple" },
  { value: "banana", label: "Banana" },
  { value: "cherry", label: "Cherry" },
];

/** Phone viewport from the docs-page repro. */
const VIEWPORT_HEIGHT = 800;

function rectAt(top: number, height = 40, width = 200): DOMRect {
  return {
    top,
    bottom: top + height,
    left: 16,
    right: 16 + width,
    width,
    height,
    x: 16,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

async function openAt(top: number, height = 40, multiple = false) {
  const user = userEvent.setup();
  render(
    <Combobox
      label={multiple ? "Toppings" : "Fruit"}
      options={options}
      multiple={multiple}
      values={multiple ? ["apple"] : undefined}
    />
  );
  const input = screen.getByRole("combobox");
  const control = input.parentElement as HTMLElement;
  vi.spyOn(control, "getBoundingClientRect").mockReturnValue(rectAt(top, height));
  await user.click(input);
  return { control, list: screen.getByRole("listbox") };
}

describe("Combobox viewport positioning", () => {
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
    // 100 + 40 + 4 gap
    expect(list.style.top).toBe("144px");
    expect(list.style.bottom).toBe("auto");
    expect(list.style.maxHeight).toBe("");
    expect(list.className).toMatch(/floating/);
  });

  it("flips a single-select list above the field when the field is near the bottom", async () => {
    const { list } = await openAt(720);
    // below: 800 - 760 - 4 = 36; above: 720 - 4 = 716 → flip, 4px above the field
    expect(list.style.top).toBe("auto");
    expect(list.style.bottom).toBe("84px");
    expect(list.style.maxHeight).toBe("");
  });

  it("flips a multi-select list when wrapped chips leave no room below", async () => {
    // A 40px field at top 500 still fits a 240px list below (800 - 544 = 256).
    // Chips that wrap the control to 80px do not (800 - 584 = 216 < 240).
    const { list } = await openAt(500, 80, true);
    expect(list.style.top).toBe("auto");
    expect(list.style.bottom).toBe("304px");
    expect(screen.getByRole("listbox")).toHaveAttribute("aria-multiselectable", "true");
  });

  it("caps the list to the roomier side when neither side fits", async () => {
    vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(300);
    const { list } = await openAt(140);
    // below: 300 - 180 - 4 = 116; above: 140 - 4 = 136 → flip, capped to 136
    expect(list.style.top).toBe("auto");
    expect(list.style.bottom).toBe("164px");
    expect(list.style.maxHeight).toBe("136px");
  });

  it("flips when a scroll moves the field against the bottom edge", async () => {
    const { control, list } = await openAt(100);
    expect(list.style.top).toBe("144px");
    vi.spyOn(control, "getBoundingClientRect").mockReturnValue(rectAt(720));
    fireEvent.scroll(window);
    expect(list.style.top).toBe("auto");
    expect(list.style.bottom).toBe("84px");
  });

  it("portals the list out of a transformed ancestor and keeps the theme host and direction", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <RialtoProvider vibe="transacting">
        <div dir="rtl" style={{ transform: "translateZ(0)" }}>
          <Combobox label="Fruit" options={options} />
        </div>
      </RialtoProvider>
    );
    const input = screen.getByRole("combobox");
    vi.spyOn(input.parentElement as HTMLElement, "getBoundingClientRect").mockReturnValue(
      rectAt(720)
    );
    await user.click(input);
    const list = screen.getByRole("listbox");
    const host = container.querySelector<HTMLElement>("[data-theme]");
    const transformed = container.querySelector<HTMLElement>("[dir='rtl']");
    expect(host).not.toBeNull();
    expect(list.parentElement).toBe(host);
    expect(transformed?.contains(list)).toBe(false);
    expect(list).toHaveAttribute("dir", "rtl");
    expect(list.style.bottom).toBe("84px");
  });

  it("keeps a dialog listbox in the dialog layer", async () => {
    const user = userEvent.setup();
    render(
      <Dialog open onClose={() => {}} title="Host">
        <Combobox label="Fruit" options={options} />
      </Dialog>
    );
    const input = screen.getByRole("combobox");
    vi.spyOn(input.parentElement as HTMLElement, "getBoundingClientRect").mockReturnValue(
      rectAt(720)
    );
    await user.click(input);
    const list = screen.getByRole("listbox");
    expect(list.closest("[data-rialto-dialog-overlay]")).not.toBeNull();
    expect(list.parentElement).not.toBe(document.body);
    expect(screen.getByRole("dialog").contains(list)).toBe(false);
  });
});
