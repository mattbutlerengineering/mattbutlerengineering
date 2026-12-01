import { beforeAll, describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BadgePage } from "./BadgePage.js";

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

describe("BadgePage documented variant union", () => {
  it("offers every documented variant in the playground, in props-table order", async () => {
    const user = userEvent.setup();
    render(<BadgePage />);

    const type = propType(section("Props"), "variant");
    const literals = documentedUnion(type);
    expect(literals).toContain("warning");

    await user.click(screen.getByRole("combobox", { name: "Variant" }));
    const options = screen.getAllByRole("option").map((option) => option.textContent?.trim());

    expect(options).toEqual(literals);
  });

  it("renders every documented variant in the Variants demo, including warning", () => {
    render(<BadgePage />);

    const literals = documentedUnion(propType(section("Props"), "variant"));
    const variants = section("Variants");
    for (const variant of literals) {
      const badge = [...variants.querySelectorAll("span")].find((el) =>
        el.className
          .split(/\s+/)
          .some((token) => token === variant || token.includes(`_${variant}_`))
      );
      expect(badge, variant).toBeTruthy();
    }

    const warning = [...variants.querySelectorAll("span")].find((el) =>
      el.className.split(/\s+/).some((token) => token.includes("_warning_"))
    );
    expect(warning).toHaveTextContent("Caution");
  });

  it("applies the warning variant when the playground selects it", async () => {
    const user = userEvent.setup();
    render(<BadgePage />);

    await user.click(screen.getByRole("combobox", { name: "Variant" }));
    await user.click(screen.getByRole("option", { name: "warning" }));

    const preview = within(section("Interactive Playground")).getByText("Badge");
    expect(preview.className.split(/\s+/).some((token) => token.includes("_warning_"))).toBe(true);
  });
});
