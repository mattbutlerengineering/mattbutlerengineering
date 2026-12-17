import { afterEach, describe, expect, it } from "vitest";
import {
  DRAWER_MIN_WIDTH,
  DRAWER_RESIZE_STEP,
  clampDrawerWidth,
  drawerMaxWidth,
  readStoredDrawerWidth,
  writeStoredDrawerWidth,
} from "./drawer-resize";

describe("clampDrawerWidth", () => {
  it("keeps a width inside the range", () => {
    expect(clampDrawerWidth(500, 1600)).toBe(500);
  });

  it("raises a narrow width to the 320px minimum", () => {
    expect(clampDrawerWidth(100, 1600)).toBe(DRAWER_MIN_WIDTH);
  });

  it("caps at 720px on a wide viewport", () => {
    expect(clampDrawerWidth(2000, 1600)).toBe(720);
  });

  it("caps at 60vw when that is smaller than 720px", () => {
    expect(drawerMaxWidth(1000)).toBe(600);
    expect(clampDrawerWidth(2000, 1000)).toBe(600);
  });

  it("never drops the maximum below the minimum", () => {
    expect(drawerMaxWidth(500)).toBe(DRAWER_MIN_WIDTH);
  });

  it("steps by 16px", () => {
    expect(DRAWER_RESIZE_STEP).toBe(16);
  });
});

describe("stored drawer width", () => {
  afterEach(() => window.localStorage.clear());

  it("round-trips a width", () => {
    writeStoredDrawerWidth("k", 512);
    expect(window.localStorage.getItem("k")).toBe("512");
    expect(readStoredDrawerWidth("k")).toBe(512);
  });

  it("returns null when nothing is stored", () => {
    expect(readStoredDrawerWidth("k")).toBeNull();
  });

  it("returns null for an unparseable value", () => {
    window.localStorage.setItem("k", "wide");
    expect(readStoredDrawerWidth("k")).toBeNull();
  });

  it("clears the stored value on null", () => {
    writeStoredDrawerWidth("k", 512);
    writeStoredDrawerWidth("k", null);
    expect(readStoredDrawerWidth("k")).toBeNull();
  });
});
