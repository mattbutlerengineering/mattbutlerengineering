import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { VenueTheme } from "@mbe/types";
import { VenueThemeScope } from "./VenueThemeScope.js";

const VALID_THEME: VenueTheme = {
  accent: "#7a1f3d",
  accentHover: "#8c2a4a",
  source: "manual",
};

function setup(theme: VenueTheme | null | undefined) {
  render(
    <VenueThemeScope theme={theme}>
      <p>child</p>
    </VenueThemeScope>
  );
  return screen.getByText("child").parentElement as HTMLElement;
}

describe("VenueThemeScope", () => {
  it("overrides rialto colour properties for a valid theme", () => {
    const wrapper = setup(VALID_THEME);
    expect(wrapper.style.getPropertyValue("--rialto-accent")).toBe("#7a1f3d");
    expect(wrapper.style.getPropertyValue("--rialto-accent-hover")).toBe("#8c2a4a");
  });

  it("applies nothing when the theme is absent", () => {
    expect(setup(undefined).style.getPropertyValue("--rialto-accent")).toBe("");
  });

  it("applies nothing when the theme is null", () => {
    expect(setup(null).style.getPropertyValue("--rialto-accent")).toBe("");
  });

  it("applies nothing — not a half theme — when the theme fails the contrast gate", () => {
    const failing = setup({ accent: "#fefefe", accentHover: "#ffffff", source: "manual" });
    expect(failing.style.getPropertyValue("--rialto-accent")).toBe("");
  });

  it("never mutates layout — the wrapper is display: contents", () => {
    expect(setup(VALID_THEME).style.display).toBe("contents");
  });

  it("updates the vars on a theme change without remounting children", () => {
    const Wrapper = ({ theme }: { theme: VenueTheme | null }) => (
      <VenueThemeScope theme={theme}>
        <input data-testid="guest-input" defaultValue="" />
      </VenueThemeScope>
    );
    const { rerender } = render(<Wrapper theme={null} />);
    const input = screen.getByTestId("guest-input") as HTMLInputElement;
    input.value = "in-progress guest name";

    rerender(<Wrapper theme={VALID_THEME} />);

    // Same DOM node (no remount) and the new theme is now applied.
    expect(screen.getByTestId("guest-input")).toBe(input);
    expect(input.value).toBe("in-progress guest name");
    expect((input.parentElement as HTMLElement).style.getPropertyValue("--rialto-accent")).toBe(
      "#7a1f3d"
    );
  });
});
