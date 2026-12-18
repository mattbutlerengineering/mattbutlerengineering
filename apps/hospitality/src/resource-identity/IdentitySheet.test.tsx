import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { IdentitySheet } from "./IdentitySheet.js";
import { sheetOrder } from "./sheet-order.js";
import { identitySheetRoutes } from "./identity-sheet-route.js";
import { CONCEPT_IDS, RESOURCE_IDS } from "./registry.js";
import { ConceptSheet } from "./ConceptSheet.js";
import { CONTROL_GLYPHS } from "./UtilityIcon.js";

describe("IdentitySheet", () => {
  it("draws the 21 chips twice, once per theme, with no resource name on the page", () => {
    const { container } = render(<IdentitySheet />);
    const panels = container.querySelectorAll("section[data-theme]");
    expect([...panels].map((p) => p.getAttribute("data-theme"))).toEqual(["light", "dark"]);
    for (const panel of panels) {
      expect(panel.querySelectorAll("svg[data-resource]")).toHaveLength(21);
    }
    for (const id of RESOURCE_IDS) {
      expect(container.textContent ?? "").not.toMatch(new RegExp(id, "i"));
    }
  });

  it("shuffles the order, the same way every render, covering every resource once", () => {
    expect(sheetOrder()).toEqual(sheetOrder());
    expect([...sheetOrder()].sort()).toEqual([...RESOURCE_IDS].sort());
    expect(sheetOrder()).not.toEqual([...RESOURCE_IDS]);
  });
});

describe("the dev-only sheet route", () => {
  it("renders the sheet at its path", async () => {
    const router = createMemoryRouter(identitySheetRoutes(), {
      initialEntries: ["/dev/identity-sheet"],
    });
    const { container } = render(<RouterProvider router={router} />);
    expect(
      await screen.findByRole("heading", { name: /identity/i }, { timeout: 5000 })
    ).toBeDefined();
    const review = container.querySelector("[data-concept-sheet]");
    expect(review).not.toBeNull();
    const recall = [...container.querySelectorAll("svg[data-resource]")].filter(
      (chip) => !review?.contains(chip)
    );
    expect(recall).toHaveLength(42);
  });

  it("reviews every concept at chip sizes 32, 24 and 20 in both themes, plus the control glyphs", () => {
    const { container } = render(<ConceptSheet />);
    const panels = container.querySelectorAll("[data-concept-panel]");
    expect([...panels].map((p) => p.getAttribute("data-theme"))).toEqual(["light", "dark"]);
    for (const panel of panels) {
      for (const id of CONCEPT_IDS) {
        const sizes = [...panel.querySelectorAll(`svg[data-resource="${id}"]`)].map((chip) =>
          chip.getAttribute("width")
        );
        expect(sizes.slice(0, 3), id).toEqual(["32", "24", "20"]);
      }
      expect(panel.querySelectorAll("svg[data-utility-icon]")).toHaveLength(CONTROL_GLYPHS.length);
    }
  });

  it("is registered in main.tsx only under import.meta.env.DEV (no route and no chunk in production)", () => {
    const main = readFileSync(join(process.cwd(), "src/main.tsx"), "utf-8");
    expect(main).toMatch(/import\.meta\.env\.DEV\s*\?\s*identitySheetRoutes\(\)\s*:\s*\[\]/);
  });
});
