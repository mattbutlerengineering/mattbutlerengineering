import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SiteNav } from "./SiteNav.js";
import type { NavHost } from "./host.js";

const props = { currentApp: "gen", currentPath: "/gen/" } as const;

afterEach(() => {
  delete window.__mbeHost;
});

describe("SiteNav", () => {
  it("renders the bundled GlobalNav when no shell hosts the page", () => {
    render(<SiteNav {...props} />);
    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });

  it("hands its slot and props to the shell, and releases them on unmount", () => {
    const claim = { update: vi.fn(), release: vi.fn() };
    const host: NavHost = { claimNav: vi.fn(() => claim) };
    window.__mbeHost = host;

    const view = render(<SiteNav {...props} />);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(host.claimNav).toHaveBeenCalledTimes(1);

    view.rerender(<SiteNav {...props} currentPath="/gen/x" />);
    expect(claim.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ currentPath: "/gen/x" })
    );

    view.unmount();
    expect(claim.release).toHaveBeenCalledTimes(1);
  });

  it("falls back to the bundled GlobalNav when the shell has no navigation remote", () => {
    window.__mbeHost = { claimNav: () => null };
    render(<SiteNav {...props} />);
    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });
});
