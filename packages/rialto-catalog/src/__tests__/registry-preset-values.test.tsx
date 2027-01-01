/**
 * A spec's preset (`checked`, `value`) is where a control starts, not where it
 * stays: a JSON spec carries no state store, so the adapter has to hold it (#14811).
 */

import { describe, it, expect, beforeAll, vi } from "vitest";
import { render, fireEvent, act } from "@testing-library/react";
import { Renderer, JSONUIProvider } from "@json-render/react";
import { registry } from "../registry.js";
import { generatedSchemas } from "../generated-schemas.js";

type Spec = Parameters<typeof Renderer>[0]["spec"];

function ui(type: string, props: Record<string, unknown>) {
  const spec: Spec = { root: "x", elements: { x: { type, props } } };
  return (
    <JSONUIProvider registry={registry}>
      <Renderer spec={spec} registry={registry} />
    </JSONUIProvider>
  );
}

const options = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Bravo" },
];

describe("controls with a preset value", () => {
  // jsdom has no layout, so it has no scrollIntoView for the open listbox to call.
  beforeAll(() => {
    Element.prototype.scrollIntoView = () => {};
  });

  it.each(["Toggle", "Checkbox"])("%s changes when clicked", (type) => {
    const { container } = render(ui(type, { label: "Patio", checked: false }));
    const input = container.querySelector("input") as HTMLInputElement;

    fireEvent.click(input);

    expect(input.checked).toBe(true);
  });

  it("Checkbox leaves the indeterminate state when clicked", () => {
    const { container } = render(ui("Checkbox", { label: "All", indeterminate: true }));
    const input = container.querySelector("input") as HTMLInputElement;

    fireEvent.click(input);

    expect(input.indeterminate).toBe(false);
  });

  it("Checkbox leaves the indeterminate state when the spec drops it", () => {
    const { container, rerender } = render(ui("Checkbox", { label: "All", indeterminate: true }));

    rerender(ui("Checkbox", { label: "All", checked: true }));

    const input = container.querySelector("input") as HTMLInputElement;
    expect(input.indeterminate).toBe(false);
    expect(input.checked).toBe(true);
  });

  it("Toggle takes a new preset when the spec changes", () => {
    const { container, rerender } = render(ui("Toggle", { label: "Patio", checked: false }));

    rerender(ui("Toggle", { label: "Patio", checked: true }));

    expect((container.querySelector("input") as HTMLInputElement).checked).toBe(true);
  });

  const segments = [
    { id: "a", label: "Alpha" },
    { id: "b", label: "Bravo" },
  ];
  const selected = (root: HTMLElement, name: string) =>
    root.querySelector(`[${name}]`)?.textContent;

  it.each([
    [
      "NumberInput",
      { label: "Covers", value: 2 },
      { value: 8 },
      (root: HTMLElement) => root.querySelector("input")?.value,
      "8",
    ],
    [
      "PinInput",
      { label: "Code", length: 2, value: "12" },
      { value: "99" },
      (root: HTMLElement) => [...root.querySelectorAll("input")].map((i) => i.value).join(""),
      "99",
    ],
    [
      "SegmentedControl",
      { segments, value: "a" },
      { value: "b" },
      (root: HTMLElement) => selected(root, 'aria-checked="true"'),
      "Bravo",
    ],
    [
      "Pagination",
      { page: 1, totalPages: 5 },
      { page: 4 },
      (root: HTMLElement) => selected(root, "aria-current"),
      "4",
    ],
    [
      "ImageUpload",
      { label: "Photo", value: "https://example.com/a.png" },
      { value: "https://example.com/b.png" },
      (root: HTMLElement) => root.querySelector("img")?.getAttribute("src"),
      "https://example.com/b.png",
    ],
  ])("%s takes a new preset when the spec changes", (type, props, change, shown, expected) => {
    const { container, rerender } = render(ui(type, props));

    rerender(ui(type, { ...props, ...change }));

    expect(shown(container)).toBe(expected);
  });

  it("Select shows the picked option", async () => {
    const { getByRole } = render(ui("Select", { label: "Room", options, value: "a" }));
    const trigger = getByRole("combobox");

    await act(async () => void fireEvent.click(trigger));
    await act(async () => void fireEvent.click(getByRole("option", { name: "Bravo" })));

    expect(trigger.textContent).toContain("Bravo");
  });

  it("Combobox shows the picked option", async () => {
    const { getByRole } = render(ui("Combobox", { label: "Room", options, value: "a" }));
    const input = getByRole("combobox") as HTMLInputElement;

    await act(async () => void fireEvent.change(input, { target: { value: "Brav" } }));
    await act(async () => void fireEvent.mouseDown(getByRole("option", { name: "Bravo" })));

    // The field shows the picked text either way; reopening shows what is selected.
    await act(async () => void fireEvent.keyDown(input, { key: "ArrowDown" }));
    expect(getByRole("option", { name: "Bravo" }).getAttribute("aria-selected")).toBe("true");
  });

  it("Tabs moves to the clicked tab", () => {
    const tabs = [
      { id: "a", label: "Alpha", content: "first" },
      { id: "b", label: "Bravo", content: "second" },
    ];
    const { getByRole } = render(ui("Tabs", { tabs, value: "a" }));

    fireEvent.click(getByRole("tab", { name: "Bravo" }));

    expect(getByRole("tab", { name: "Bravo" }).getAttribute("aria-selected")).toBe("true");
  });

  it("Slider moves from its preset", () => {
    const { container } = render(ui("Slider", { label: "Volume", value: 20 }));
    const input = container.querySelector("input") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "50" } });

    expect(input.value).toBe("50");
  });

  it("Collapsible opens from a closed preset", () => {
    const { getByRole } = render(ui("Collapsible", { trigger: "More", open: false }));

    fireEvent.click(getByRole("button", { name: "More" }));

    expect(getByRole("button", { name: "More" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("a disabled Select with a preset does not open", async () => {
    const { getByRole, queryByRole } = render(
      ui("Select", { label: "Room", options, value: "a", disabled: true })
    );

    await act(async () => void fireEvent.click(getByRole("combobox")));

    expect(queryByRole("option", { name: "Bravo" })).toBeNull();
  });

  it("Select starts at its defaultValue", () => {
    const { getByRole } = render(ui("Select", { label: "Room", options, defaultValue: "b" }));

    expect(getByRole("combobox").textContent).toContain("Bravo");
  });

  it("keeps the user's change when the spec is sent again, with or without its preset", () => {
    const { container, rerender } = render(ui("Toggle", { label: "Patio", checked: true }));
    const input = container.querySelector("input") as HTMLInputElement;
    fireEvent.click(input);

    rerender(ui("Toggle", { label: "Patio", checked: true }));
    expect(input.checked).toBe(false);

    rerender(ui("Toggle", { label: "Patio" }));
    expect(input.checked).toBe(false);

    rerender(ui("Toggle", { label: "Patio", checked: true }));
    expect(input.checked).toBe(false);
    fireEvent.click(input);
    expect(input.checked).toBe(true);
    expect(input.getAttribute("aria-checked")).toBe("true");
  });

  it.each([
    ["Toggle", { label: "Patio", checked: false }],
    ["Checkbox", { label: "Patio", checked: false }],
    ["Slider", { label: "Volume", value: 20 }],
  ])("%s still runs the spec's change action", async (type, props) => {
    const saved = vi.fn();
    const spec = {
      root: "x",
      elements: { x: { type, props, on: { change: { action: "save" } } } },
    } as Spec;
    const { container } = render(
      <JSONUIProvider registry={registry} handlers={{ save: saved }}>
        <Renderer spec={spec} registry={registry} />
      </JSONUIProvider>
    );
    const input = container.querySelector("input") as HTMLInputElement;

    await act(async () => {
      if (type === "Slider") fireEvent.change(input, { target: { value: "50" } });
      else fireEvent.click(input);
    });

    expect(saved).toHaveBeenCalledOnce();
  });

  // A new component with one of these props must say which kind it is.
  it("accounts for every catalog component that takes a preset", () => {
    const editable = ["Checkbox", "Combobox", "Select", "Slider", "Tabs", "Toggle"];
    const editableElsewhere = ["ImageUpload", "NumberInput", "Pagination", "PinInput"];
    // Never controlled by their adapter, or display only.
    const notControlled = ["Autocomplete", "ChatHistory", "Meter", "Progress", "Stat"];
    const known = [
      ...editable,
      ...editableElsewhere,
      ...notControlled,
      "SegmentedControl",
      "Steps",
    ];

    const withPreset = Object.entries(generatedSchemas)
      .filter(([, schema]) =>
        ["value", "checked", "page", "activeId", "currentStep"].some(
          (key) => key in (schema as { shape: object }).shape
        )
      )
      .map(([name]) => name);

    expect(withPreset.filter((name) => !known.includes(name))).toEqual([]);
  });
});
