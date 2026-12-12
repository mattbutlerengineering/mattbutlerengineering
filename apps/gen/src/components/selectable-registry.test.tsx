import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ComponentRegistry, Spec } from "@json-render/react";
import {
  NodeSelectionContext,
  createSelectableRegistry,
  stampNodeKeys,
} from "./selectable-registry.js";

describe("stampNodeKeys", () => {
  const spec: Spec = {
    root: "page",
    elements: {
      page: { type: "Stack", props: {}, children: ["title"] },
      title: { type: "Text", props: { value: "Hello" }, children: [] },
    },
  };

  it("stamps every element with its own spec key", () => {
    const stamped = stampNodeKeys(spec);
    expect((stamped.elements.page as { genKey?: string }).genKey).toBe("page");
    expect((stamped.elements.title as { genKey?: string }).genKey).toBe("title");
  });

  it("preserves every other field on each element", () => {
    const stamped = stampNodeKeys(spec);
    expect(stamped.elements.title).toMatchObject({
      type: "Text",
      props: { value: "Hello" },
      children: [],
    });
  });

  it("does not mutate the input spec", () => {
    stampNodeKeys(spec);
    expect((spec.elements.page as { genKey?: string }).genKey).toBeUndefined();
  });
});

describe("createSelectableRegistry", () => {
  const base: ComponentRegistry = {
    Text: ({ element }) => <span>{String(element.props?.value ?? "")}</span>,
  };
  const on = () => ({ emit: () => {}, shouldPreventDefault: false, bound: false });

  it("wraps a stamped element so its output carries data-gen-node with the spec key", () => {
    const spec = stampNodeKeys({
      root: "page",
      elements: { page: { type: "Text", props: { value: "Hi" }, children: [] } },
    });
    const registry = createSelectableRegistry(base);
    const Text = registry.Text!;
    render(<Text element={spec.elements.page!} emit={() => {}} on={on} />);
    expect(screen.getByText("Hi").closest("[data-gen-node]")?.getAttribute("data-gen-node")).toBe(
      "page"
    );
  });

  it("renders unwrapped, with no data-gen-node, when the element was never stamped", () => {
    const unstamped: Spec = {
      root: "page",
      elements: { page: { type: "Text", props: { value: "Hi" }, children: [] } },
    };
    const registry = createSelectableRegistry(base);
    const Text = registry.Text!;
    render(<Text element={unstamped.elements.page!} emit={() => {}} on={on} />);
    expect(screen.getByText("Hi").closest("[data-gen-node]")).toBeNull();
  });

  it("marks data-selected, data-cursor and data-changed from NodeSelectionContext", () => {
    const spec = stampNodeKeys({
      root: "page",
      elements: { page: { type: "Text", props: { value: "Hi" }, children: [] } },
    });
    const registry = createSelectableRegistry(base);
    const Text = registry.Text!;
    render(
      <NodeSelectionContext.Provider
        value={{ selectedKey: "page", cursorKey: "page", changedKey: "page" }}
      >
        <Text element={spec.elements.page!} emit={() => {}} on={on} />
      </NodeSelectionContext.Provider>
    );
    const node = screen.getByText("Hi").closest("[data-gen-node]");
    expect(node?.getAttribute("data-selected")).toBe("true");
    expect(node?.getAttribute("data-cursor")).toBe("true");
    expect(node?.getAttribute("data-changed")).toBe("true");
  });

  it("leaves data-selected, data-cursor and data-changed unset for a different node key", () => {
    const spec = stampNodeKeys({
      root: "page",
      elements: { page: { type: "Text", props: { value: "Hi" }, children: [] } },
    });
    const registry = createSelectableRegistry(base);
    const Text = registry.Text!;
    render(
      <NodeSelectionContext.Provider
        value={{ selectedKey: "other", cursorKey: "other", changedKey: "other" }}
      >
        <Text element={spec.elements.page!} emit={() => {}} on={on} />
      </NodeSelectionContext.Provider>
    );
    const node = screen.getByText("Hi").closest("[data-gen-node]");
    expect(node?.getAttribute("data-selected")).toBeNull();
    expect(node?.getAttribute("data-cursor")).toBeNull();
    expect(node?.getAttribute("data-changed")).toBeNull();
  });

  it("sets a readable displayName per wrapped type", () => {
    const registry = createSelectableRegistry(base);
    expect(registry.Text!.displayName).toBe("Selectable(Text)");
  });
});
