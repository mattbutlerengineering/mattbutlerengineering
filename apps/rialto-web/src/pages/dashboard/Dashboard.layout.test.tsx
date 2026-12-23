import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { RialtoProvider } from "@mattbutlerengineering/rialto";
import { Dashboard } from "./Dashboard";

function renderDashboard(dir: "ltr" | "rtl" = "ltr") {
  return render(
    <MemoryRouter initialEntries={["/demos/dashboard"]}>
      <RialtoProvider theme="dark">
        <div dir={dir}>
          <Dashboard />
        </div>
      </RialtoProvider>
    </MemoryRouter>
  );
}

/**
 * Best Lap's label is an inline span and Tooltip's trigger wrapper is
 * inline-flex. They must share a dedicated column layout parent inside the
 * Card; sitting as direct Card children puts "BEST LAP" and "1:24.892" on
 * one line with no gap.
 */
function expectBestLapStacked() {
  const label = screen.getByText("Best Lap");
  const value = screen.getByText("1:24.892");
  const tooltipWrapper = value.parentElement;
  expect(tooltipWrapper, "lap time stays inside the Tooltip trigger wrapper").not.toBeNull();

  const layoutParent = label.parentElement;
  expect(layoutParent, "Best Lap label has a layout parent").not.toBeNull();
  expect(layoutParent).toBe(tooltipWrapper?.parentElement);
  expect(layoutParent?.className).toMatch(/stack/);
  expect(layoutParent?.className).toMatch(/alignStart/);
  expect(layoutParent).toContainElement(screen.getByText("-0.342s"));

  const card = layoutParent?.parentElement;
  expect(card, "layout parent sits inside the Best Lap card").not.toBeNull();
  expect(card).not.toHaveTextContent("Lap Progress");
  expect(card).not.toHaveTextContent("Tire Health");
}

describe("Dashboard — Best Lap stat card layout", () => {
  it("stacks the Best Lap label above the lap time instead of flowing them inline", () => {
    renderDashboard();
    expectBestLapStacked();
  });

  it("keeps the same stacked Best Lap layout in RTL", () => {
    renderDashboard("rtl");
    expectBestLapStacked();
  });

  it("leaves the Best Lap tooltip wired to the lap time", () => {
    renderDashboard();

    const value = screen.getByText("1:24.892");
    expect(value.parentElement?.tagName).toBe("DIV");
    expect(screen.getByText("-0.342s")).toBeInTheDocument();
    expect(screen.getByText("Qualifying")).toBeInTheDocument();
  });
});
