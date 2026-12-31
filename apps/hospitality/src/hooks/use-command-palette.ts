import { useState, useMemo, useCallback, createElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { CommandItem } from "@mattbutlerengineering/rialto";
import type { NavSection } from "../nav-sections.js";
import type { NavAction } from "../nav-actions.js";
import { useViewport } from "./useViewport.js";
import { ResourceChip } from "../resource-identity/ResourceChip.js";
import { UtilityIcon } from "../resource-identity/UtilityIcon.js";
import { navMarkOf } from "../resource-identity/nav-mark.js";
import type { ResourceId } from "../resource-identity/registry.js";
import { availabilityPath } from "../components/availability/availability-address.js";

/* ── Types ──────────────────────────────────────── */

interface UseCommandPaletteOptions {
  sections: readonly NavSection[];
  runAction: (action: NavAction) => void;
  toggleTheme: () => void;
  /** Only a manager can add a floor plan, so only a manager is offered it. */
  isManager: boolean;
}

interface UseCommandPaletteResult {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  readonly items: CommandItem[];
  readonly groups: string[];
}

/* ── Helpers ────────────────────────────────────── */

const ICON_SIZE = 20;

/** A resource or concept wears its sticker; only a control (the theme toggle) a line glyph. */
function iconFor(id: string, resource: ResourceId | undefined): ReactNode {
  const mark = navMarkOf(id, resource);
  if (mark === null) return null;
  return mark.kind === "sticker"
    ? createElement(ResourceChip, { resource: mark.id, size: ICON_SIZE })
    : createElement(UtilityIcon, { glyph: mark.glyph });
}

function sectionGroupName(section: NavSection, t: TFunction): string {
  return section.label ?? t("commandPalette.navigationGroup");
}

function buildNavItems(
  sections: readonly NavSection[],
  runAction: (action: NavAction) => void,
  t: TFunction
): CommandItem[] {
  const modKey =
    typeof navigator !== "undefined" && navigator.platform?.includes("Mac") ? "\u2318" : "Ctrl";
  return sections.flatMap((section) => {
    const group = sectionGroupName(section, t);
    return section.items.map((item) => ({
      id: item.id,
      label: item.label,
      group,
      icon: iconFor(item.id, item.resource),
      ...(item.id === "chat-panel" ? { shortcut: [modKey, "J"] } : {}),
      onSelect: () => runAction(item.action),
    }));
  });
}

function buildActionItems(
  runAction: (action: NavAction) => void,
  toggleTheme: () => void,
  isManager: boolean,
  t: TFunction
): CommandItem[] {
  const group = t("commandPalette.actionsGroup");
  const newFloorPlan: CommandItem = {
    id: "action-new-floor-plan",
    label: t("floorPlan.newDialog.title"),
    group,
    icon: iconFor("action-new-floor-plan", "floorPlan"),
    onSelect: () =>
      runAction({
        type: "route",
        path: `${availabilityPath({ view: "floorPlans" })}?new=true`,
      }),
  };
  return [
    {
      id: "action-new-reservation",
      label: t("newReservation.title"),
      group,
      icon: iconFor("action-new-reservation", "reservation"),
      // Carries the intent the Reservations page reads on arrival (architecture § Amendment
      // 2026-09-04) — landing on the Timeline left the operator to find the button themselves.
      onSelect: () => runAction({ type: "route", path: "/reservations?new=true" }),
    },
    {
      id: "action-walkin",
      label: t("commandPalette.walkInGuest"),
      group,
      icon: iconFor("action-walkin", "walkIn"),
      onSelect: () => runAction({ type: "route", path: "/timeline?walkin=true" }),
    },
    ...(isManager ? [newFloorPlan] : []),
    {
      id: "action-toggle-theme",
      label: t("commandPalette.toggleTheme"),
      group,
      icon: iconFor("action-toggle-theme", undefined),
      onSelect: toggleTheme,
    },
  ];
}

/* ── Group ordering ─────────────────────────────── */

function buildGroups(sections: readonly NavSection[], t: TFunction): string[] {
  const sectionNames = sections.map((section) => sectionGroupName(section, t));
  // "Actions" leads: on an empty query the palette opens on what a Host does, not where they go
  // (ux.md Flow 5). Section names follow, deduplicated in nav order.
  const unique = Array.from(new Set(sectionNames));
  return [t("commandPalette.actionsGroup"), ...unique];
}

/* ── Hook ───────────────────────────────────────── */

/**
 * Manages command palette state — items derived from nav sections plus
 * quick-action shortcuts. The CommandPalette component handles the
 * ⌘K / Ctrl+K keyboard shortcut internally.
 */
export function useCommandPalette({
  sections,
  runAction,
  toggleTheme,
  isManager,
}: UseCommandPaletteOptions): UseCommandPaletteResult {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  // A resize can change what the page mounts under the palette, and what mounts takes focus from
  // it, so keys typed into the palette would act there (#8029). The palette closes instead.
  const viewport = useViewport();
  const [openedAt, setOpenedAt] = useState(viewport);
  if (viewport !== openedAt) {
    setOpenedAt(viewport);
    setOpen(false);
  }

  const items = useMemo(
    () => [
      ...buildNavItems(sections, runAction, t),
      ...buildActionItems(runAction, toggleTheme, isManager, t),
    ],
    [sections, runAction, toggleTheme, isManager, t]
  );

  const groups = useMemo(() => buildGroups(sections, t), [sections, t]);

  const stableSetOpen = useCallback((next: boolean) => {
    setOpen(next);
  }, []);

  return { open, setOpen: stableSetOpen, items, groups };
}
