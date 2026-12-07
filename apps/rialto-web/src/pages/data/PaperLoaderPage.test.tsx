import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PaperLoaderPage } from "./PaperLoaderPage.js";

describe("PaperLoaderPage", () => {
  it("shows a named loader", () => {
    render(<PaperLoaderPage />);
    expect(screen.getByRole("img", { name: "Finding tables" })).toBeInTheDocument();
  });
});
