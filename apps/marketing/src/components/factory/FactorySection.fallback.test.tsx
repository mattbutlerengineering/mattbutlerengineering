import { afterEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { FactorySection } from "./FactorySection.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("FactorySection without WebGL 2", () => {
  it("shows the still diagram in place of an empty canvas", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private readonly callback: IntersectionObserverCallback) {}
        observe = () =>
          this.callback(
            [{ isIntersecting: true }] as unknown as IntersectionObserverEntry[],
            this as unknown as IntersectionObserver
          );
        unobserve = () => {};
        disconnect = () => {};
        takeRecords = () => [];
      }
    );

    const { container } = render(
      <MemoryRouter>
        <FactorySection />
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(container.querySelector("[data-factory-still]")).toBeInTheDocument()
    );
    expect(container.querySelector("canvas")).toBeNull();
  });
});
