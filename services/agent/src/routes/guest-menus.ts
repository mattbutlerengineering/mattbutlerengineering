import type { PublicMenu, PublicMenuDetail } from "@mbe/types";
import { priceText } from "./gen-tool-support.js";

const MAX_FETCHED_MENUS = 3;
const MAX_MENU_SECTIONS = 10;
const MAX_MENU_ITEMS_PER_SECTION = 25;
const MAX_TOTAL_MENU_ITEMS = 60;
const MAX_MENU_DESCRIPTION_CHARS = 180;

/**
 * What `incomplete` means, for a prompt or a tool description. Not part of the payload: an
 * instruction inside tool data is ignored by design (ADR-052).
 */
export const INCOMPLETE_MENU_RULE =
  "When menus come back with `incomplete`, you have not seen everything the venue serves (`menusNotShown` names whole menus you did not see): never say a dish or menu is not offered because it is missing, say you can't see the whole menu.";

export interface GuestMenuList {
  readonly menus: readonly PublicMenuDetail[];
  /** Names of published menus that are not in `menus`: past the limit, or they could not be read. */
  readonly leftOut: readonly string[];
}

export function truncateText(value: string | null | undefined, maxChars: number): string | null {
  if (value == null) return null;
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars - 1).trimEnd()}…`;
}

/** `readMenu` answers null for a menu unpublished since it was listed, and throws on a failed read. */
export async function readGuestMenus(
  listed: readonly PublicMenu[],
  readMenu: (menuSlug: string) => Promise<PublicMenuDetail | null>
): Promise<GuestMenuList> {
  const reads = await Promise.all(
    listed.slice(0, MAX_FETCHED_MENUS).map(async ({ name, slug }) => {
      try {
        return { menu: await readMenu(slug), failed: null };
      } catch {
        return { menu: null, failed: name };
      }
    })
  );
  return {
    menus: reads.flatMap(({ menu }) => (menu ? [menu] : [])),
    leftOut: [
      ...reads.flatMap(({ failed }) => (failed === null ? [] : [failed])),
      ...listed.slice(MAX_FETCHED_MENUS).map(({ name }) => name),
    ],
  };
}

/**
 * What an assistant is shown: capped, and marked as such so it does not read a gap as a "no".
 * `withCents` adds the raw minor units for a caller that computes with prices.
 */
export function guestMenusPayload({ menus, leftOut }: GuestMenuList, { withCents = false } = {}) {
  let remainingItems = MAX_TOTAL_MENU_ITEMS;
  let isCut = false;
  const shown = menus.map((menu) => {
    isCut ||= menu.sections.length > MAX_MENU_SECTIONS;
    return {
      name: menu.name,
      currencyCode: menu.currencyCode,
      sections: menu.sections.slice(0, MAX_MENU_SECTIONS).map((section) => {
        const cap = Math.max(0, Math.min(MAX_MENU_ITEMS_PER_SECTION, remainingItems));
        isCut ||= section.items.length > cap;
        const items = section.items.slice(0, cap).map((item) => ({
          name: item.name,
          description: truncateText(item.description, MAX_MENU_DESCRIPTION_CHARS),
          price: priceText(item.priceCents, menu.currencyCode),
          ...(withCents ? { priceCents: item.priceCents } : {}),
          status: item.status,
        }));
        remainingItems -= items.length;
        return { name: section.name, items };
      }),
    };
  });
  return {
    menus: shown,
    ...(leftOut.length > 0 ? { menusNotShown: leftOut } : {}),
    ...(isCut || leftOut.length > 0 ? { incomplete: true } : {}),
  };
}
