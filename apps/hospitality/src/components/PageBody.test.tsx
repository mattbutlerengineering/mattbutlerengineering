import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PageBody } from "./PageBody.js";

describe("PageBody", () => {
  it("defaults to full width and flow layout", () => {
    render(<PageBody>content</PageBody>);
    const body = screen.getByText("content");
    expect(body).toHaveAttribute("data-width", "full");
    expect(body).toHaveAttribute("data-layout", "flow");
  });

  it("exposes the requested width and layout", () => {
    render(
      <PageBody width="reading" layout="fill">
        content
      </PageBody>
    );
    const body = screen.getByText("content");
    expect(body).toHaveAttribute("data-width", "reading");
    expect(body).toHaveAttribute("data-layout", "fill");
  });
});
