// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { buildStripeCardElementOptions, resolveStripeTextColor } from "./stripe-card-style.js";

describe("stripe-card-style (#12869)", () => {
  afterEach(() => {
    document.documentElement.style.removeProperty("--rialto-text-primary");
    document.documentElement.style.removeProperty("--rialto-text-tertiary");
    document.documentElement.style.removeProperty("--rialto-error");
  });

  it("falls back to concrete hex colors when CSS variables are unset", () => {
    expect(resolveStripeTextColor("--rialto-text-primary")).toBe("#1a1a1a");
    const opts = buildStripeCardElementOptions();
    expect(opts.style.base.color).toBe("#1a1a1a");
    expect(opts.style.base["::placeholder"].color).toBe("#6b7280");
    expect(opts.style.invalid.color).toBe("#dc2626");
    expect(opts.style.base.color.startsWith("var(")).toBe(false);
  });

  it("resolves computed CSS custom properties from the root or target element", () => {
    document.documentElement.style.setProperty("--rialto-text-primary", "#112233");
    document.documentElement.style.setProperty("--rialto-text-tertiary", "#445566");
    document.documentElement.style.setProperty("--rialto-error", "#cc0000");

    const opts = buildStripeCardElementOptions();
    expect(opts.style.base.color).toBe("#112233");
    expect(opts.style.base["::placeholder"].color).toBe("#445566");
    expect(opts.style.invalid.color).toBe("#cc0000");
  });

  it("falls back if the computed property value still contains var()", () => {
    const el = document.createElement("div");
    el.style.setProperty("--rialto-text-primary", "var(--other-token)");
    document.body.appendChild(el);
    try {
      expect(resolveStripeTextColor("--rialto-text-primary", "#1a1a1a", el)).toBe("#1a1a1a");
    } finally {
      el.remove();
    }
  });
});
