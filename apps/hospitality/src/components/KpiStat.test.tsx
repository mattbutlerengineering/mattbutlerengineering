import { describe, it, expect, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { KpiStat } from "./KpiStat.js";

function setReducedMotion(matches: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? matches : false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// Real rialto `Stat` on purpose: the contract under test is that the override reaches the
// `role="group"` element only when the value is nullish.
describe("KpiStat", () => {
  afterEach(() => {
    setReducedMotion(true);
  });

  it.each([null, undefined])(
    "renders a dash and speaks 'unavailable' when value is %s",
    (value) => {
      render(<KpiStat label="Total" value={value} />);

      const group = screen.getByRole("group", { name: "Total, unavailable" });
      expect(group).toHaveTextContent("—");
      expect(group).toHaveTextContent("Total");
      expect(group.querySelector("[aria-hidden='true']")).toBeNull();
    }
  );

  it("leaves Stat's own label untouched and hides visual digit clones from assistive tech", () => {
    render(<KpiStat label="Total" value={12} />);

    const group = screen.getByRole("group", { name: "Total" });
    expect(group.querySelector("[aria-hidden='true']")).toHaveTextContent("12");
    expect(group).not.toHaveTextContent("—");
    expect(screen.queryByRole("group", { name: /unavailable/ })).toBeNull();
  });

  it("updates numeric values cleanly under full motion and across null/retry transitions", async () => {
    setReducedMotion(false);
    const { rerender } = render(<KpiStat label="Total" value={null} />);
    expect(screen.getByRole("group", { name: "Total, unavailable" })).toHaveTextContent("—");

    rerender(<KpiStat label="Total" value={9} />);
    let group = screen.getByRole("group", { name: "Total" });
    expect(group.querySelector("[aria-hidden='true']")).toHaveTextContent("9");

    rerender(<KpiStat label="Total" value={12} />);
    group = screen.getByRole("group", { name: "Total" });
    await waitFor(() =>
      expect(group.querySelector("[aria-hidden='true']")).toHaveTextContent("12")
    );

    rerender(<KpiStat label="Total" value={null} />);
    expect(screen.getByRole("group", { name: "Total, unavailable" })).toHaveTextContent("—");

    rerender(<KpiStat label="Total" value={8} />);
    group = screen.getByRole("group", { name: "Total" });
    await waitFor(() => expect(group.querySelector("[aria-hidden='true']")).toHaveTextContent("8"));
  });

  it("treats 0 as a real value, not as unavailable", () => {
    render(<KpiStat label="Cancelled" value={0} />);

    expect(screen.getByRole("group", { name: "Cancelled" })).toHaveTextContent("0");
  });

  it("accepts a preformatted string value without AnimatedNumber wrappers", () => {
    render(<KpiStat label="Covers" value="48 / 60" />);

    const group = screen.getByRole("group", { name: "Covers" });
    expect(group).toHaveTextContent("48 / 60");
    expect(group.querySelector("[aria-hidden='true']")).toBeNull();
  });
});
