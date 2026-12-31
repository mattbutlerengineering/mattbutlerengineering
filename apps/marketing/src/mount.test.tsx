import { act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  delete window.__mbeHost;
  vi.restoreAllMocks();
});

describe("mount, as the shell calls it", () => {
  it("renders into the element, leaves it empty on unmount, and can mount again", async () => {
    window.__mbeHost = { claimNav: () => null };
    // The route fallback's bare Skeletons warn in development; that predates the shell.
    const warn = console.warn.bind(console);
    vi.spyOn(console, "warn").mockImplementation((message: unknown, ...rest) => {
      if (!String(message).startsWith("Skeleton:")) warn(message, ...rest);
    });
    window.history.replaceState(null, "", "/");
    // Imported once hosted: `main` mounts itself on a standalone page.
    const { mount } = await import("./mount.js");

    for (const _visit of [1, 2]) {
      const element = document.body.appendChild(document.createElement("div"));
      let unmount = () => {};
      await act(async () => {
        unmount = mount(element);
      });
      await waitFor(() => expect(element.childElementCount).toBeGreaterThan(0));
      act(() => unmount());
      expect(element.childElementCount).toBe(0);
      element.remove();
    }
  });
});
