import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import type { VenueTheme } from "@mbe/types/schemas";
import { ThemeOptionalSection } from "./ThemeOptionalSection.js";

const AXE = { rules: { "color-contrast": { enabled: false } } };

function setup(initial: VenueTheme | null = null) {
  const onChange = vi.fn();
  function Host() {
    const [theme, setTheme] = useState<VenueTheme | null>(initial);
    return (
      <main>
        <ThemeOptionalSection
          theme={theme}
          onChange={(next) => {
            onChange(next);
            setTheme(next);
          }}
        />
      </main>
    );
  }
  const view = render(<Host />);
  return { ...view, onChange };
}

const accent = () => screen.getByLabelText("Accent colour");

describe("ThemeOptionalSection", () => {
  it("has no axe violations", async () => {
    const { container } = setup();
    expect((await axe(container, AXE)).violations).toEqual([]);
  });

  it("is optional: it says so and starts with no theme chosen", () => {
    const { onChange } = setup();
    expect(screen.getByText(/optional/i)).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reports a readable manual theme with a derived hover colour", () => {
    const { onChange } = setup();
    fireEvent.change(accent(), { target: { value: "#7a1f3d" } });
    const theme = onChange.mock.lastCall?.[0] as VenueTheme;
    expect(theme.accent).toBe("#7a1f3d");
    expect(theme.source).toBe("manual");
    expect(theme.accentHover).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("holds back an unreadable colour, says why, and offers a readable shade", () => {
    const { onChange } = setup();
    fireEvent.change(accent(), { target: { value: "#808080" } });
    expect(onChange.mock.lastCall?.[0]).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(/contrast/i);
    fireEvent.click(screen.getByRole("button", { name: /Use a readable shade/ }));
    expect(onChange.mock.lastCall?.[0]).not.toBeNull();
  });

  it("clears the theme when the colour is emptied", () => {
    const { onChange } = setup({ accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" });
    fireEvent.change(accent(), { target: { value: "" } });
    expect(onChange.mock.lastCall?.[0]).toBeNull();
  });

  it("is keyboard operable: every control is a native focusable element", () => {
    setup();
    expect(accent().tagName).toBe("INPUT");
    expect(accent()).not.toHaveAttribute("tabindex", "-1");
  });
});
