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
  home: "home",
  menus: "folder",
  profile: "user",
  settings: "settings",
  terminology: "file-text",
  admin: "users",
  "action-toggle-theme": "settings",
};

const FALLBACK_CONCEPT = "file";
const SIZE = 20;

export function UtilityIcon({ navId }: { readonly navId: string }): ReactElement | null {
  const icon = getIcon(CONCEPT_BY_NAV_ID[navId] ?? FALLBACK_CONCEPT);
  if (icon === undefined) return null;
  // Typed loosely so the data attribute is accepted, as ResourceChip does for its glyph.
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
