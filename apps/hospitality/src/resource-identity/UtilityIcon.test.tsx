import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import {
  CONTROL_GLYPHS,
  CONTROL_SIZES,
  CONTROL_STROKE,
  UtilityIcon,
  controlGlyphForNavId,
} from "./UtilityIcon.js";

describe("UtilityIcon (control glyphs, ADR-072)", () => {
  it("draws every control in one line style: one stroke width, the label's colour, no fill", () => {
    expect(CONTROL_GLYPHS.length).toBeGreaterThanOrEqual(7);
    for (const glyph of CONTROL_GLYPHS) {
      const { container, unmount } = render(<UtilityIcon glyph={glyph} />);
      const svg = container.querySelector("svg");
      expect(svg, glyph).not.toBeNull();
      expect(svg?.getAttribute("data-utility-icon"), glyph).toBe(glyph);
      expect(svg?.getAttribute("aria-hidden"), glyph).toBe("true");
      expect(svg?.getAttribute("stroke"), glyph).toBe("currentColor");
      expect(svg?.getAttribute("fill"), glyph).toBe("none");
      expect(svg?.getAttribute("stroke-width"), glyph).toBe(String(CONTROL_STROKE));
      const shapes = [...container.querySelectorAll("path")];
      expect(shapes.length, glyph).toBeGreaterThan(0);
      for (const shape of shapes) {
        expect(shape.getAttribute("vector-effect")).toBe("non-scaling-stroke");
        expect(shape.getAttribute("stroke")).toBeNull();
        expect(shape.getAttribute("fill")).toBeNull();
      }
      expect(container.innerHTML, glyph).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
      unmount();
    }
  });

  it("gives each glyph its own drawing", () => {
    const drawn = CONTROL_GLYPHS.map((glyph) => {
      const { container, unmount } = render(<UtilityIcon glyph={glyph} />);
      const html = container.querySelector("svg")?.innerHTML;
      unmount();
      return html;
    });
    expect(new Set(drawn).size).toBe(CONTROL_GLYPHS.length);
  });

  it("has one size per context", () => {
    expect(CONTROL_SIZES).toEqual({ mark: 20, inline: 16, disclosure: 12 });
    const { container } = render(<UtilityIcon glyph="chevron" context="disclosure" />);
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("12");
    const mark = render(<UtilityIcon glyph="menu" />).container.querySelector("svg");
    expect(mark?.getAttribute("width")).toBe("20");
    expect(mark?.getAttribute("height")).toBe("20");
  });

  it("names only controls by nav id: sign out and the theme toggle, never a concept", () => {
    expect(controlGlyphForNavId("signout")).toBe("signout");
    expect(controlGlyphForNavId("action-toggle-theme")).toBe("theme");
    for (const concept of ["home", "briefing", "chat", "menus", "events", "admin", "settings"]) {
      expect(controlGlyphForNavId(concept), concept).toBeNull();
    }
  });
});
