// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { buildStripeAppearance, resolveStripeTextColor } from "./stripe-card-style.js";

describe("stripe-card-style (#12869, #12870)", () => {
  afterEach(() => {
    document.documentElement.style.removeProperty("--rialto-text-primary");
    document.documentElement.style.removeProperty("--rialto-text-secondary");
    document.documentElement.style.removeProperty("--rialto-text-tertiary");
    document.documentElement.style.removeProperty("--rialto-surface");
    document.documentElement.style.removeProperty("--rialto-border");
    document.documentElement.style.removeProperty("--rialto-accent");
    document.documentElement.style.removeProperty("--rialto-error");
  });

  it("falls back to concrete hex colors when CSS variables are unset", () => {
    expect(resolveStripeTextColor("--rialto-text-primary")).toBe("#1a1918");
    const appearance = buildStripeAppearance();
    expect(appearance.variables?.colorText).toBe("#1a1918");
    expect(appearance.variables?.colorTextPlaceholder).toBe("#6c6868");
    expect(appearance.variables?.colorDanger).toBe("#a94134");
    expect(appearance.variables?.colorPrimary).toBe("#b0841e");
    expect(JSON.stringify(appearance)).not.toContain("var(");
  });

  it("resolves computed CSS custom properties from the root element", () => {
    document.documentElement.style.setProperty("--rialto-text-primary", "#112233");
    document.documentElement.style.setProperty("--rialto-text-tertiary", "#445566");
    document.documentElement.style.setProperty("--rialto-accent", "#7a1f3d");
    document.documentElement.style.setProperty("--rialto-error", "#cc0000");

    const appearance = buildStripeAppearance();
    expect(appearance.variables?.colorText).toBe("#112233");
    expect(appearance.variables?.colorTextPlaceholder).toBe("#445566");
    expect(appearance.variables?.colorPrimary).toBe("#7a1f3d");
    expect(appearance.variables?.colorDanger).toBe("#cc0000");
  });

  it("prefers scoped container CSS vars (e.g. dark VenueThemeScope) over documentElement", () => {
    document.documentElement.style.setProperty("--rialto-text-primary", "#1a1a1a");
    document.documentElement.style.setProperty("--rialto-surface", "#ffffff");
    const scope = document.createElement("div");
    scope.style.setProperty("--rialto-text-primary", "#f5f5f5");
    scope.style.setProperty("--rialto-surface", "#121212");
    document.body.appendChild(scope);
    try {
      const appearance = buildStripeAppearance(scope);
      expect(appearance.variables?.colorText).toBe("#f5f5f5");
      expect(appearance.variables?.colorBackground).toBe("#121212");
    } finally {
      scope.remove();
    }
  });

  it("normalizes CSS Color Level 4 space-separated rgb() with slash alpha to rgba()", () => {
    document.documentElement.style.setProperty("--rialto-text-primary", "rgb(240 242 245)");
    document.documentElement.style.setProperty("--rialto-text-tertiary", "rgb(240 242 245 / 0.6)");
    document.documentElement.style.setProperty("--rialto-error", "rgb(220 38 38 / 80%)");

    const appearance = buildStripeAppearance();
    expect(appearance.variables?.colorText).toBe("rgb(240, 242, 245)");
    expect(appearance.variables?.colorTextPlaceholder).toBe("rgba(240, 242, 245, 0.6)");
    expect(appearance.variables?.colorDanger).toBe("rgba(220, 38, 38, 0.8)");
  });

  it("falls back if the computed property value still contains var() anywhere", () => {
    const el = document.createElement("div");
    el.style.setProperty(
      "--rialto-text-primary",
      "color-mix(in srgb, var(--other-token) 80%, black)"
    );
    document.body.appendChild(el);
    try {
      expect(resolveStripeTextColor("--rialto-text-primary", "#1a1918", el)).toBe("#1a1918");
    } finally {
      el.remove();
    }
  });
});
