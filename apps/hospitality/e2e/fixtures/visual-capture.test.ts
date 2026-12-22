import { describe, expect, it } from "vitest";
import {
  checkScrollPositions,
  computeNearestScrollTop,
  formatScrollFailure,
  resolveScrollTargets,
} from "../helpers/visual-capture.js";

describe("visual-capture scroll target helpers", () => {
  it("defaults both navigation and content targets to top-left (0, 0)", () => {
    expect(resolveScrollTargets()).toEqual({
      nav: { left: 0, top: 0 },
      content: { left: 0, top: 0 },
    });
  });

  it("allows independent partial overrides for nav and content targets", () => {
    expect(resolveScrollTargets({ nav: { top: 240 }, content: { left: 16, top: 480 } })).toEqual({
      nav: { left: 0, top: 240 },
      content: { left: 16, top: 480 },
    });
  });

  it("passes when both scrollers match their targets independently", () => {
    const targets = resolveScrollTargets({ nav: { top: 120 }, content: { top: 300 } });
    expect(
      checkScrollPositions(
        {
          nav: { left: 0, top: 120, scrollWidth: 240, scrollHeight: 1000 },
          content: { left: 0, top: 300, scrollWidth: 1040, scrollHeight: 2000 },
        },
        targets
      )
    ).toEqual([]);
  });

  it("allows absent/hidden nav when target is default (0, 0)", () => {
    const targets = resolveScrollTargets();
    expect(
      checkScrollPositions(
        {
          nav: null,
          content: { left: 0, top: 0, scrollWidth: 375, scrollHeight: 1200 },
        },
        targets
      )
    ).toEqual([]);
  });

  it("reports a mismatch when an explicit non-zero nav target is requested on a hidden/absent nav", () => {
    const targets = resolveScrollTargets({ nav: { top: 150 } });
    const mismatches = checkScrollPositions(
      {
        nav: null,
        content: { left: 0, top: 0, scrollWidth: 375, scrollHeight: 1200 },
      },
      targets
    );
    expect(mismatches).toEqual([
      { scroller: "nav", expected: { left: 0, top: 150 }, actual: null },
    ]);
  });

  it("reports nav and content drift independently", () => {
    const targets = resolveScrollTargets();
    const observed = {
      nav: { left: 0, top: 95, scrollWidth: 240, scrollHeight: 900 },
      content: { left: 12, top: 320, scrollWidth: 1280, scrollHeight: 1600 },
    };
    const mismatches = checkScrollPositions(observed, targets);
    expect(mismatches).toEqual([
      { scroller: "nav", expected: { left: 0, top: 0 }, actual: { left: 0, top: 95 } },
      { scroller: "content", expected: { left: 0, top: 0 }, actual: { left: 12, top: 320 } },
    ]);

    const message = formatScrollFailure({
      route: "profile",
      viewport: { width: 1280, height: 720 },
      targets,
      observed,
      mismatches,
      stableFrames: 2,
      maxFrames: 10,
    });
    expect(message).toContain("profile");
    expect(message).toContain("1280x720");
    expect(message).toContain("nav");
    expect(message).toContain("top=95");
    expect(message).toContain("content");
    expect(message).toContain("left=12");
    expect(message).toContain("top=320");
    expect(message).toContain("2 consecutive animation frames");
  });

  it("reports missing content scroller even with default targets", () => {
    const targets = resolveScrollTargets();
    const mismatches = checkScrollPositions({ nav: null, content: null }, targets);
    expect(mismatches).toEqual([
      { scroller: "content", expected: { left: 0, top: 0 }, actual: null },
    ]);
  });

  it("computeNearestScrollTop keeps active nav items visible with block: 'nearest' semantics", () => {
    // Already visible: leaves scrollTop untouched.
    expect(computeNearestScrollTop(100, 300, 50, 140, 180)).toBe(50);
    // Below the fold: scrolls down just enough to reveal the bottom edge.
    expect(computeNearestScrollTop(100, 300, 50, 310, 350)).toBe(100);
    // Above the fold: scrolls up just enough to reveal the top edge, clamped at 0.
    expect(computeNearestScrollTop(100, 300, 50, 70, 110)).toBe(20);
    expect(computeNearestScrollTop(100, 300, 10, 20, 60)).toBe(0);
  });
});
