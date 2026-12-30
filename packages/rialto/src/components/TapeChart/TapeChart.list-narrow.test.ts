/**
 * At a 375px viewport the reservation-timeline example column is about 279px.
 * List rows keep a three-track grid (`auto 1fr auto`) and nowrap status/price,
 * so guest names ellipsize ("Clara Suz…") and room · nights · source wraps
 * onto three lines. The day header keeps heading and summary side by side, so
 * both wrap. jsdom does not apply these stylesheets.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("TapeChart list view in a narrow column", () => {
  const css = readFileSync(path.join(__dirname, "TapeChart.module.css"), "utf8");

  it("sizes the list as an inline container so a narrow chart can restack", () => {
    const listView = /\.listView\s*\{([^}]+)\}/.exec(css)?.[1] ?? "";
    expect(listView).toMatch(/container-type:\s*inline-size/);
    expect(listView).toMatch(/min-inline-size:\s*0/);
  });

  it("stacks the day heading above the daily summary when the list is narrow", () => {
    const narrow = /@container[^{]*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(css).toMatch(/@container\s+tapechart-list\s*\(\s*max-width:\s*32rem\s*\)/);
    expect(narrow).toMatch(/\.listDayHeader\s*\{[^}]*flex-direction:\s*column/);
    expect(narrow).toMatch(/\.listDayHeader\s*\{[^}]*align-items:\s*stretch/);
  });

  it("stacks name/details above status/price in a narrow list row", () => {
    const narrow = /@container[^{]*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(narrow).toMatch(
      /\.listView\s+\.listRow\s*\{[^}]*grid-template-columns:\s*minmax\(\s*0\s*,\s*1fr\s*\)/
    );
    expect(narrow).toMatch(/\.listView\s+\.listRowGuestName\s*\{[^}]*white-space:\s*normal/);
    expect(narrow).toMatch(/\.listView\s+\.listRowStatus\s*\{[^}]*justify-self:\s*start/);
  });

  it("keeps the desktop list row as a name column beside status/price", () => {
    const listRow = /\.listRow\s*\{([^}]+)\}/.exec(css)?.[1] ?? "";
    expect(listRow).toMatch(/grid-template-columns:\s*auto 1fr auto/);
    const header = /\.listDayHeader\s*\{([^}]+)\}/.exec(css)?.[1] ?? "";
    expect(header).toMatch(/justify-content:\s*space-between/);
    expect(header).not.toMatch(/flex-direction:\s*column/);
  });
});
