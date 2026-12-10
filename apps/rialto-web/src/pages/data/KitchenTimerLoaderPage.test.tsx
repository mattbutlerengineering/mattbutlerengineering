import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { KitchenTimerLoaderPage } from "./KitchenTimerLoaderPage.js";

describe("KitchenTimerLoaderPage", () => {
  it("shows a named loader at every size", () => {
    render(<KitchenTimerLoaderPage />);
    expect(screen.getAllByRole("img", { name: /^Plating your order/ })).toHaveLength(3);
  });
});
