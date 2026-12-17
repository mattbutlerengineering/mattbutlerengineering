/**
 * Resizable Drawer (#12618): handle semantics, keyboard steps, reset and persistence.
 * jsdom's innerWidth is 1024, so the maximum is floor(0.6 * 1024) = 614.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Drawer } from "./Drawer";

const KEY = "test-drawer-width";

function renderDrawer(props: { resizableStorageKey?: string; side?: "right" | "left" } = {}) {
  return render(
    <Drawer open title="Chat" onClose={vi.fn()} {...props}>
      <p>Body</p>
    </Drawer>
  );
}

const panel = () => screen.getByRole("dialog");

afterEach(() => {
  window.localStorage.clear();
  Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true });
});

describe("Drawer resize", () => {
  it("renders no handle unless opted in", () => {
    renderDrawer();
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("renders a vertical separator with value bounds when opted in", () => {
    renderDrawer({ resizableStorageKey: KEY });
    const handle = screen.getByRole("separator");
    expect(handle).toHaveAttribute("aria-orientation", "vertical");
    expect(handle).toHaveAttribute("aria-valuemin", "320");
    expect(handle).toHaveAttribute("aria-valuemax", "614");
    expect(handle).toHaveAttribute("aria-valuenow", "400");
    expect(handle).toHaveAttribute("tabindex", "0");
  });

  it("keeps the default width when nothing was resized", () => {
    renderDrawer({ resizableStorageKey: KEY });
    expect(panel().style.width).toBe("");
  });

  it("widens by 16px on ArrowLeft for a right drawer and stores the width", async () => {
    renderDrawer({ resizableStorageKey: KEY });
    screen.getByRole("separator").focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(panel().style.width).toBe("416px");
    expect(window.localStorage.getItem(KEY)).toBe("416");
  });

  it("narrows by 16px on ArrowRight", async () => {
    renderDrawer({ resizableStorageKey: KEY });
    screen.getByRole("separator").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(panel().style.width).toBe("384px");
  });

  it("jumps to the minimum on Home and the maximum on End", async () => {
    renderDrawer({ resizableStorageKey: KEY });
    screen.getByRole("separator").focus();
    await userEvent.keyboard("{Home}");
    expect(panel().style.width).toBe("320px");
    await userEvent.keyboard("{End}");
    expect(panel().style.width).toBe("614px");
  });

  it("clamps repeated steps at the maximum", async () => {
    renderDrawer({ resizableStorageKey: KEY });
    screen.getByRole("separator").focus();
    await userEvent.keyboard("{End}{ArrowLeft}");
    expect(panel().style.width).toBe("614px");
  });

  it("resets to the default on double-click and clears storage", async () => {
    renderDrawer({ resizableStorageKey: KEY });
    const handle = screen.getByRole("separator");
    handle.focus();
    await userEvent.keyboard("{ArrowLeft}");
    await userEvent.dblClick(handle);
    expect(panel().style.width).toBe("");
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("restores a stored width on open", () => {
    window.localStorage.setItem(KEY, "500");
    renderDrawer({ resizableStorageKey: KEY });
    expect(panel().style.width).toBe("500px");
  });

  it("clamps a stored width that is out of range", () => {
    window.localStorage.setItem(KEY, "5000");
    renderDrawer({ resizableStorageKey: KEY });
    expect(panel().style.width).toBe("614px");
  });

  it("widens by the pointer drag distance", () => {
    renderDrawer({ resizableStorageKey: KEY });
    const handle = screen.getByRole("separator");
    handle.setPointerCapture = vi.fn();
    handle.releasePointerCapture = vi.fn();
    fireEvent.pointerDown(handle, { clientX: 600, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 540, pointerId: 1 });
    expect(panel().style.width).toBe("460px");
    fireEvent.pointerUp(handle, { clientX: 540, pointerId: 1 });
    expect(window.localStorage.getItem(KEY)).toBe("460");
  });

  it("drags the other way for a left drawer", () => {
    renderDrawer({ resizableStorageKey: KEY, side: "left" });
    const handle = screen.getByRole("separator");
    handle.setPointerCapture = vi.fn();
    handle.releasePointerCapture = vi.fn();
    fireEvent.pointerDown(handle, { clientX: 400, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 450, pointerId: 1 });
    expect(panel().style.width).toBe("450px");
  });

  it("renders no handle and ignores a stored width below 600px", () => {
    Object.defineProperty(window, "innerWidth", { value: 500, configurable: true });
    window.localStorage.setItem(KEY, "500");
    renderDrawer({ resizableStorageKey: KEY });
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    expect(panel().style.width).toBe("");
  });
});
