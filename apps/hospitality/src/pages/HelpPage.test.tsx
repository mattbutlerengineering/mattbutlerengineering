import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { axe } from "vitest-axe";
import { HelpPage } from "./HelpPage.js";

function renderPage(address = "/help") {
  return render(
    <MemoryRouter initialEntries={[address]}>
      <main>
        <HelpPage />
      </main>
    </MemoryRouter>
  );
}

const contents = () => within(screen.getByRole("navigation", { name: "On this page" }));

describe("HelpPage (#15351)", () => {
  it("holds the availability guide, then the terminology", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Help");
    const parts = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(parts).toEqual(["How availability works", "Terminology"]);
  });

  it("lists every section in the contents, in page order, each leading to its heading", async () => {
    renderPage();
    const links = contents().getAllByRole("link");
    const headings = [2, 3].flatMap((level) => screen.getAllByRole("heading", { level }));
    expect(links).toHaveLength(headings.length);
    for (const link of links) {
      await userEvent.click(link);
      const target = headings.find((h) => h.textContent === link.textContent);
      expect(target, link.textContent ?? "").toHaveFocus();
    }
  });

  it("opens at the part its address names", () => {
    renderPage("/help#terminology");
    expect(screen.getByRole("heading", { level: 2, name: "Terminology" })).toHaveFocus();
  });

  it("has no accessibility violations", async () => {
    const { container } = renderPage();
    const results = await axe(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
