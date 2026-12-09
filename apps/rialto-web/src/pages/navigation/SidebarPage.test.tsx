import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SidebarPage } from "./SidebarPage";

describe("SidebarPage headings", () => {
  it("titles the live-example section for what it contains: a pointer to the real sidebar, not an embedded demo", () => {
    render(<SidebarPage />);

    expect(
      screen.getByRole("heading", { name: "About the Live Example", level: 2 })
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Live Demo" })).not.toBeInTheDocument();
  });
});
