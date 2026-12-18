import { describe, expect, it, vi } from "vitest";
import { clampDrawerWidth, readDrawerWidth, writeDrawerWidth } from "./drawer-width.js";

describe("resizable drawer width", () => {
  it("clamps against both desktop bounds and the viewport cap", () => {
    expect(clampDrawerWidth(200, 1280)).toBe(320);
    expect(clampDrawerWidth(900, 1280)).toBe(720);
    expect(clampDrawerWidth(700, 800)).toBe(480);
    expect(clampDrawerWidth(417.7, 800)).toBe(418);
  });

  it("restores a preference and removes it on reset", () => {
    const key = "drawer-width-test";
    expect(readDrawerWidth(key)).toBeNull();
    expect(writeDrawerWidth(key, 512)).toBe(true);
    expect(readDrawerWidth(key)).toBe(512);
    writeDrawerWidth(key, null);
    expect(readDrawerWidth(key)).toBeNull();
  });

  it("reports a blocked write without throwing", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    try {
      expect(writeDrawerWidth("drawer-width-blocked", 512)).toBe(false);
    } finally {
      setItem.mockRestore();
    }
  });

  it("ignores invalid saved values", () => {
    localStorage.setItem("bad-drawer-width", "invalid");
    expect(readDrawerWidth("bad-drawer-width")).toBeNull();
    localStorage.removeItem("bad-drawer-width");
  });
});
