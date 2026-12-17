import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { ResourceChip } from "./ResourceChip.js";
import { CONCEPT_IDS, RESOURCE_IDS, identityOf } from "./registry.js";

describe("ResourceChip", () => {
  it("draws the resource's own sticker in its slot, hidden from assistive tech", () => {
    for (const id of RESOURCE_IDS) {
      const { slot } = identityOf(id);
      const { container, unmount } = render(<ResourceChip resource={id} />);
      const svg = container.querySelector("svg[data-identity]");
      expect(svg, id).not.toBeNull();
      expect(svg?.getAttribute("data-identity")).toBe(slot);
      expect(svg?.getAttribute("data-resource")).toBe(id);
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
      expect(svg?.getAttribute("viewBox")).toBe("0 0 48 48");
      expect(svg?.querySelector("[data-sticker]")?.childElementCount, id).toBeGreaterThan(0);
      expect(svg?.querySelector(".lucide"), id).toBeNull();
      unmount();
    }
  });

  it("draws a concept's sticker in the neutral slot, with the same shadow, hidden from assistive tech", () => {
    for (const id of CONCEPT_IDS) {
      const { container, unmount } = render(<ResourceChip resource={id} size={20} />);
      const svg = container.querySelector("svg[data-identity]");
      expect(svg, id).not.toBeNull();
      expect(svg?.getAttribute("data-identity"), id).toBe("none");
      expect(svg?.getAttribute("data-resource")).toBe(id);
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
      expect(svg?.querySelector("[data-sticker]")?.getAttribute("data-identity")).toBe("none");
      expect(svg?.querySelector("[data-sticker-shadow]")?.innerHTML).toBe(
        svg?.querySelector("[data-sticker]")?.innerHTML
      );
      unmount();
    }
  });

  it("draws no frame: the sticker is the whole mark", () => {
    const { container } = render(<ResourceChip resource="guest" />);
    expect(container.querySelector("[data-frame]")).toBeNull();
  });

  it("draws the hard shadow as an offset copy of the sticker, with no filter", () => {
    for (const id of RESOURCE_IDS) {
      const { container, unmount } = render(<ResourceChip resource={id} size={24} />);
      const shadow = container.querySelector("[data-sticker-shadow]");
      const sticker = container.querySelector("[data-sticker]");
      expect(shadow?.getAttribute("transform"), id).toBe("translate(2 2.5)");
      expect(shadow?.innerHTML, id).toBe(sticker?.innerHTML);
      expect(container.querySelector("svg")?.getAttribute("style"), id).toBeNull();
      unmount();
    }
  });

  it("sizes the svg", () => {
    const { container } = render(<ResourceChip resource="guest" size={32} />);
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("32");
    expect(container.querySelector("svg")?.getAttribute("height")).toBe("32");
  });

  it("defaults to 24", () => {
    const { container } = render(<ResourceChip resource="guest" />);
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("24");
  });

  it("renders nothing for an unknown id", () => {
    const { container } = render(<ResourceChip resource="nope" />);
    expect(container.firstChild).toBeNull();
  });
});
