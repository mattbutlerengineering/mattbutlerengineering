import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { axe } from "vitest-axe";
import { HelpPage } from "./HelpPage.js";

describe("HelpPage (#15351)", () => {
  it("renders a contents list, the availability guide, and terminology in one page", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/help"]}>
        <HelpPage />
      </MemoryRouter>
    );

    expect(screen.getByRole("heading", { level: 1, name: "Help" })).toBeInTheDocument();

    const toc = screen.getByRole("navigation", { name: "On this page" });
    expect(toc).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "How availability works" })).toHaveAttribute(
      "href",
      "#availability"
    );
    expect(screen.getByRole("link", { name: "Terminology" })).toHaveAttribute(
      "href",
      "#terminology"
    );

    expect(
      screen.getByRole("heading", { level: 2, name: "How availability works" })
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Terminology" })).toBeInTheDocument();

    expect((await axe(container)).violations).toEqual([]);
  });
});
