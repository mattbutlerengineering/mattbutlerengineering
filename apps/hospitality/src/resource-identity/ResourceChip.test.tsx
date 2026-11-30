import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { ResourceChip } from "./ResourceChip.js";
import { RESOURCE_IDS, identityOf } from "./registry.js";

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

  it("draws no frame: the sticker is the whole mark", () => {
    const { container } = render(<ResourceChip resource="guest" />);
    expect(container.querySelector("[data-frame]")).toBeNull();
  });

  it("scales the hard shadow with the chip", () => {
    const { container } = render(<ResourceChip resource="guest" size={24} />);
    const svg = container.querySelector<SVGElement>("svg[data-identity]");
    expect(svg?.style.getPropertyValue("--sticker-unit")).toBe("0.5px");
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
