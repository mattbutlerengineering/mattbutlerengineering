import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { ResourceChip } from "./ResourceChip.js";
import { RESOURCE_IDS, identityOf } from "./registry.js";

const FRAME_TAG = { circle: "circle", square: "rect", hexagon: "polygon" } as const;

describe("ResourceChip", () => {
  it("draws the resource's own frame, slot and glyph, hidden from assistive tech", () => {
    for (const id of RESOURCE_IDS) {
      const { slot, shape } = identityOf(id);
      const { container, unmount } = render(<ResourceChip resource={id} />);
      const svg = container.querySelector("svg[data-identity]");
      expect(svg, id).not.toBeNull();
      expect(svg?.getAttribute("data-identity")).toBe(slot);
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
      expect(svg?.querySelector(`[data-frame="${shape}"]`)?.tagName.toLowerCase()).toBe(
        FRAME_TAG[shape]
      );
      expect(svg?.querySelector("[data-glyph]"), id).not.toBeNull();
      unmount();
    }
  });

  it("uses the three frame shapes", () => {
    const shapes = new Set(
      RESOURCE_IDS.map((id) => {
        const { container, unmount } = render(<ResourceChip resource={id} />);
        const shape = container.querySelector("[data-frame]")?.getAttribute("data-frame");
        unmount();
        return shape;
      })
    );
    expect([...shapes].sort()).toEqual(["circle", "hexagon", "square"]);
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
