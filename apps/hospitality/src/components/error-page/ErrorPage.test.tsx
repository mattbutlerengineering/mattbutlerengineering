import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { handleErrorBoundary } from "@mbe/sentry/react";
import { ErrorPage } from "./ErrorPage.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { isBusyError } from "./is-busy-error.js";
import { ApiClientError } from "@mbe/api-client";

vi.mock("@mbe/sentry/react", () => ({ handleErrorBoundary: vi.fn() }));

function apiError(status: number) {
  return new ApiClientError({ type: "about:blank", title: "x", status, detail: "x" });
}

describe("ErrorPage", () => {
  it.each([
    ["forbidden", "That door is staff-only."],
    ["busy", "We're slammed right now."],
    ["broken", "The kitchen dropped a plate."],
  ] as const)("titles the %s page", (kind, title) => {
    render(<ErrorPage kind={kind} />);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
  });

  it.each(["forbidden", "busy", "broken"] as const)("focuses the %s heading", (kind) => {
    render(<ErrorPage kind={kind} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("keeps the art decorative and still", () => {
    const { container } = render(<ErrorPage kind="broken" />);
    const art = container.querySelector("svg[data-error-art]");
    expect(art).toHaveAttribute("aria-hidden", "true");
    expect(art?.querySelector("animate, animateTransform")).toBeNull();
  });
});

describe("RouteErrorPage", () => {
  it("catches a lazy chunk that fails to load, reports it and offers a reload", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const failure = new TypeError("Failed to fetch dynamically imported module");
    const router = createMemoryRouter([
      {
        path: "/",
        lazy: undefined,
        loader: () => {
          throw failure;
        },
        element: <div />,
        errorElement: <RouteErrorPage />,
        HydrateFallback: () => null,
      },
    ]);
    render(<RouterProvider router={router} />);
    expect(
      await screen.findByRole("heading", { name: "The kitchen dropped a plate." })
    ).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    // Reported from an effect, which can run after the heading is already on screen.
    await waitFor(() =>
      expect(handleErrorBoundary).toHaveBeenCalledWith(failure, expect.anything())
    );
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    expect(screen.getByRole("link", { name: "Check system status" })).toHaveAttribute(
      "href",
      "/status"
    );
    // The crashed route's own wrapper is gone: the page must still let the document scroll.
    expect(screen.getByRole("main").closest("[data-guest-surface]")).not.toBeNull();
  });
});

describe("isBusyError", () => {
  it("is true only for a 408 or 429 from the API", () => {
    expect(isBusyError(apiError(408))).toBe(true);
    expect(isBusyError(apiError(429))).toBe(true);
    expect(isBusyError(apiError(404))).toBe(false);
    expect(isBusyError(apiError(503))).toBe(false);
    expect(isBusyError(new Error("network"))).toBe(false);
  });
});
