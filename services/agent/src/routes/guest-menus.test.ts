import { describe, expect, it, vi } from "vitest";
import type { PublicMenu, PublicMenuDetail } from "@mbe/types";
import { guestMenusPayload, readGuestMenus } from "./guest-menus.js";

const listed = (name: string): PublicMenu => ({
  id: name,
  name,
  slug: name.toLowerCase(),
  description: null,
  displayOrder: 0,
});

const detail = (name: string, dishes = 1): PublicMenuDetail => ({
  ...listed(name),
  currencyCode: "USD",
  sections: [
    {
      id: "s1",
      name: "All",
      displayOrder: 0,
      items: Array.from({ length: dishes }, (_, i) => ({
        id: `i${i}`,
        name: `Dish ${i}`,
        description: null,
        priceCents: 1200,
        status: "AVAILABLE" as const,
        displayOrder: i,
      })),
    },
  ],
});

describe("guest menus (#14706)", () => {
  it("names a menu that could not be read instead of dropping it", async () => {
    const read = await readGuestMenus([listed("Lunch"), listed("Dinner")], async (slug) => {
      if (slug === "dinner") throw new Error("503");
      return detail("Lunch");
    });
    expect(read.menus.map((m) => m.name)).toEqual(["Lunch"]);
    expect(read.leftOut).toEqual(["Dinner"]);
    const payload = guestMenusPayload(read);
    expect(payload.menusNotShown).toEqual(["Dinner"]);
    // A fact only: instructions inside tool data are ignored by design, so the rule is said outside.
    expect(payload.incomplete).toBe(true);
  });

  it("names the menus past the third, and does not name one that was just unpublished", async () => {
    const readMenu = vi.fn(async (slug: string) => (slug === "b" ? null : detail(slug)));
    const read = await readGuestMenus(["A", "B", "C", "D"].map(listed), readMenu);
    expect(readMenu).toHaveBeenCalledTimes(3);
    expect(read.leftOut).toEqual(["D"]);
  });

  it("says so when dishes were cut", () => {
    const payload = guestMenusPayload({ menus: [detail("Dinner", 26)], leftOut: [] });
    expect(payload.menus[0]?.sections[0]?.items).toHaveLength(25);
    expect(payload.incomplete).toBe(true);
    expect(payload).not.toHaveProperty("menusNotShown");
  });

  it("adds nothing to a menu shown in full", () => {
    const payload = guestMenusPayload({ menus: [detail("Dinner")], leftOut: [] });
    expect(Object.keys(payload)).toEqual(["menus"]);
  });
});
