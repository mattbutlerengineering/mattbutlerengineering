import { createElement, type ReactElement } from "react";
import { getIcon } from "@mattbutlerengineering/rialto";
import styles from "./UtilityIcon.module.css";

/**
 * The plain icon a utility nav item (one that shows several resources or none) wears in place of a
 * chip: one colour (the label's), no frame, no identity slot. Keyed by nav item id.
 */
const CONCEPT_BY_NAV_ID: Readonly<Record<string, string>> = {
  briefing: "clipboard",
  night: "chart",
  timeline: "checklist",
  host: "users",
  home: "home",
  menus: "utensils",
  profile: "user",
  settings: "settings",
  terminology: "book-open",
  admin: "shield-check",
  chat: "message",
  signout: "logout",
  "action-toggle-theme": "theme",
};

const FALLBACK_CONCEPT = "file";
const SIZE = 20;

/** Whether a nav item has an icon of its own, so none ends up on the generic file fallback. */
export function hasUtilityIcon(navId: string): boolean {
  const concept = CONCEPT_BY_NAV_ID[navId];
  return concept !== undefined && getIcon(concept) !== undefined;
}

export function UtilityIcon({ navId }: { readonly navId: string }): ReactElement | null {
  const icon = getIcon(CONCEPT_BY_NAV_ID[navId] ?? FALLBACK_CONCEPT);
  if (icon === undefined) return null;
  // Typed loosely so the data attribute is accepted.
  const props: Record<string, unknown> = {
    className: styles["icon"],
    "data-utility-icon": navId,
    width: SIZE,
    height: SIZE,
    strokeWidth: 1.75,
    "aria-hidden": true,
    focusable: false,
  };
  return createElement(icon, props);
}
