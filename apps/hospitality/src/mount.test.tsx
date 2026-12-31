import { act, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => {
  delete window.__mbeHost;
});

describe("mount, as the shell calls it", () => {
  it("renders into the element, leaves it empty on unmount, and can mount again", async () => {
    window.__mbeHost = { claimNav: () => null };
    window.history.replaceState(null, "", "/hospitality/book/some-venue");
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
