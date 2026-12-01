import { beforeAll, describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProgressPage } from "./ProgressPage.js";

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = () => {};
});

function section(title: string): HTMLElement {
  const heading = screen.getByRole("heading", { name: title });
  const root = heading.parentElement;
  if (!root) throw new Error(`missing section ${title}`);
  return root;
}

/** Quoted string literals from a props-table type cell, in documented order. */
function documentedUnion(type: string): string[] {
  return [...type.matchAll(/"([^"]+)"/g)].flatMap((match) => (match[1] ? [match[1]] : []));
}

function propType(propsSection: HTMLElement, propName: string): string {
  const name = within(propsSection).getByText(propName);
  const row = name.closest("tr");
  if (!row) throw new Error(`no props row for ${propName}`);
  const typeCell = row.querySelectorAll("td")[1];
  const type = typeCell?.textContent?.trim() ?? "";
  if (documentedUnion(type).length === 0) {
    throw new Error(`no union literals for ${propName}: ${type}`);
  }
  return type;
}

describe("ProgressPage documented size union", () => {
  it("offers every documented size in the playground, in props-table order", async () => {
    const user = userEvent.setup();
    render(<ProgressPage />);

    const type = propType(section("Progress Props"), "size");
    const literals = documentedUnion(type);
    expect(literals).toContain("lg");

    await user.click(screen.getByRole("combobox", { name: "Size" }));
    const options = screen.getAllByRole("option").map((option) => option.textContent?.trim());

    expect(options).toEqual(literals);
  });

  it("applies the lg size when the playground selects it", async () => {
    const user = userEvent.setup();
    render(<ProgressPage />);

    await user.click(screen.getByRole("combobox", { name: "Size" }));
    await user.click(screen.getByRole("option", { name: "lg" }));

    const bar = within(section("Interactive Playground")).getByRole("progressbar");
    expect(bar.className.split(/\s+/).some((token) => token.includes("_trackLg_"))).toBe(true);
  });
});
