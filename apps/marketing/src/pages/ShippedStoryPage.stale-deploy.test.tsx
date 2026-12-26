import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { ShippedStoryPage } from "./ShippedStoryPage.js";

// A stale deploy 404s the story chunk; installPreloadErrorReload calls
// preventDefault, so vite's import resolves undefined while the page reloads.
vi.mock("virtual:shipped-story-loaders", () => ({
  default: { demo: () => Promise.resolve(undefined) },
}));
vi.mock("../data/shipped-features.js", () => ({
  findShippedSummary: () => ({ slug: "demo", title: "Demo feature" }),
}));

describe("ShippedStoryPage on a stale deploy", () => {
  it("stays on the loading status while the page reloads", async () => {
    await act(async () => {
      render(
        <MemoryRouter initialEntries={["/shipped/demo"]}>
          <Routes>
            <Route path="/shipped/:slug" element={<ShippedStoryPage />} />
          </Routes>
        </MemoryRouter>
      );
    });
    expect(screen.getByRole("status")).toHaveTextContent("Loading story");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Demo feature");
  });
});
