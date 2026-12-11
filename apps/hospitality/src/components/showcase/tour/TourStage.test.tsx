import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import enUS from "../../../i18n/catalogs/en-US.json";
import { STAGES } from "./tour-script.js";
import { TourGrain, TourStage } from "./TourStage.js";
import { TourStills } from "./TourStills.js";

describe("TourStage", () => {
  it.each(STAGES.map((s) => s.id))("draws %s as 4 or 5 shadowed planes, aria-hidden", (id) => {
    const { container } = render(<TourStage stage={id} grainId="g" />);
    const root = container.querySelector(`[data-stage="${id}"]`);
    expect(root?.getAttribute("aria-hidden")).toBe("true");
    const planes = root!.querySelectorAll("[data-plane]");
    expect(planes.length).toBeGreaterThanOrEqual(4);
    expect(planes.length).toBeLessThanOrEqual(5);
    // Every plane except the backdrop casts a shadow on the one behind.
    expect(root!.querySelectorAll("[data-plane][data-shadow]").length).toBe(planes.length - 1);
  });

  it("jointed puppets pin shoulder, elbow and knee and expose limb angle properties", () => {
    const { container } = render(<TourStage stage="booking" grainId="g" />);
    const puppets = container.querySelectorAll("[data-puppet]");
    expect(puppets.length).toBe(2);
    for (const p of puppets) {
      const pins = [...p.querySelectorAll("[data-pin]")].map((n) => n.getAttribute("data-pin"));
      for (const joint of ["shoulder", "elbow", "knee"]) expect(pins).toContain(joint);
      expect(p.getAttribute("style") ?? "").toContain("--shoulder-angle");
      expect(p.querySelectorAll("[data-limb]").length).toBe(3);
    }
  });

  it("puts the knee pin on the leg pivot so pin and joint agree", () => {
    const { container } = render(<TourStage stage="booking" grainId="g" />);
    for (const p of container.querySelectorAll("[data-puppet]")) {
      const pin = p.querySelector('[data-pin="knee"]')!;
      expect(Number(pin.getAttribute("cy") ?? 0)).toBe(0);
      expect(Number(pin.getAttribute("cx") ?? 0)).toBe(0);
    }
  });

  it("sets one stage light property and uses no raster or video", () => {
    const { container } = render(<TourStage stage="receipt" grainId="g" />);
    const root = container.querySelector<HTMLElement>('[data-stage="receipt"]')!;
    expect(root.style.getPropertyValue("--tour-tint")).toMatch(/^var\(--rialto-/);
    expect(container.querySelector("img, video, canvas, image")).toBeNull();
  });
});

describe("TourStills", () => {
  it("shows five stages with captions and defines the grain once", () => {
    const { container, getByText } = render(<TourStills />);
    expect(container.querySelectorAll("[data-stage]").length).toBe(5);
    expect(container.querySelectorAll("filter").length).toBe(1);
    expect(getByText(enUS.showcase.tour.stages.setup)).toBeTruthy();
    expect(getByText(enUS.showcase.tour.stages.receipt)).toBeTruthy();
  });

  it("TourGrain renders a single feTurbulence filter", () => {
    const { container } = render(
      <svg>
        <TourGrain id="x" />
      </svg>
    );
    expect(container.querySelectorAll("feTurbulence").length).toBe(1);
  });
});
