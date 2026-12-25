import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { GuestSurface } from "../components/GuestSurface.js";
import { resourceForPath } from "./resource-for-path.js";

/**
 * Guests never see staff identity styling (PRD out of scope). Three seams keep it out: guest
 * routes mount outside the layout that owns the page scope, the resolver names no resource for
 * them, and nothing a guest renders imports a chip, the page context or an identity slot.
 */
const SRC = join(import.meta.dirname, "..");
const main = readFileSync(join(SRC, "main.tsx"), "utf8");

const GUEST_ROUTES = [
  "book/:venueSlug",
  "book/:venueSlug/checkout",
  "menu/:venueSlug",
  "menu/:venueSlug/:menuSlug",
  "reservations/manage",
  "i/:token",
  "p/:token",
];

describe("guest surfaces carry no identity", () => {
  it("GuestSurface renders no data-identity other than none", () => {
    const { container } = render(
      <GuestSurface>
        <p>guest page</p>
      </GuestSurface>
    );
    const scoped = [...container.querySelectorAll("[data-identity]")].map((el) =>
      el.getAttribute("data-identity")
    );
    expect(scoped.filter((slot) => slot !== "none")).toEqual([]);
  });

  it("the booking widget imports no chip, page context or identity scope", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return files(full);
        return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [full] : [];
      });
    const offenders = files(join(SRC, "components", "booking-widget")).filter((file) =>
      /resource-identity|data-identity|--rialto-identity/.test(readFileSync(file, "utf8"))
    );
    expect(offenders).toEqual([]);
  });

  it.each(GUEST_ROUTES)("route %s mounts in GuestSurface, outside DashboardLayout", (path) => {
    const at = main.indexOf(`path: "${path}"`);
    expect(at, path).toBeGreaterThan(-1);
    const block = main.slice(at, at + 250);
    expect(block).toContain("<GuestSurface>");
    // The signed-in layout's route comes after every guest route in the table.
    expect(at).toBeLessThan(main.indexOf("<DashboardLayout />"));
  });

  it("only the dashboard layout opens a page identity scope", () => {
    const owners = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return owners(full);
        return /\.tsx$/.test(name) &&
          !/\.test\./.test(name) &&
          /<PageIdentityScope\b/.test(readFileSync(full, "utf8"))
          ? [name]
          : [];
      });
    expect(owners(SRC)).toEqual(["DashboardLayout.tsx"]);
  });

  it.each([
    "/book/some-venue",
    "/book/some-venue/checkout",
    "/menu/some-venue",
    "/reservations/manage",
    "/i/abc",
  ])("the resolver names no resource for %s", (path) => {
    expect(resourceForPath(path, "")).toBeNull();
  });
});
