import { use, useLayoutEffect, useState, type RefObject } from "react";
import { DialogLayerContext } from "../components/Dialog/DialogLayerContext";

/**
 * Where a viewport-fixed panel should mount, and the direction to copy onto it.
 *
 * Inside a Dialog the panel joins that dialog's layer so it stays in the focus
 * trap and stacking context. Otherwise it leaves the trigger's subtree — a
 * transformed ancestor (Card is a motion element; an identity transform is still
 * a containing block) would shift viewport coordinates, and a scroll container
 * would clip an absolutely positioned list. The nearest `[data-theme]` provider
 * keeps theme and vibe variables; `document.body` is the fallback. `dir` is the
 * anchor's resolved direction so a panel portaled out of a `[dir]` subtree does
 * not become LTR. Undefined inside a dialog, where the panel inherits it.
 */
export function useFloatingPortal(anchorRef: RefObject<HTMLElement | null>): {
  portalTarget: HTMLElement | null;
  dir: "ltr" | "rtl" | undefined;
} {
  const dialogLayer = use(DialogLayerContext);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [dir, setDir] = useState<"ltr" | "rtl" | undefined>(undefined);

  // The theme host and direction are ancestors of the anchor, settled once it
  // commits. Same measurement Popover uses for its panel.
  useLayoutEffect(() => {
    const el = anchorRef.current;
    if (!el) return;
    const provider = el.parentElement?.closest<HTMLElement>("[data-theme]") ?? null;
    setHost(provider === document.documentElement ? null : provider);
    setDir(getComputedStyle(el).direction === "rtl" ? "rtl" : "ltr");
  }, [anchorRef]);

  const portalTarget =
    dialogLayer ?? host ?? (typeof document === "undefined" ? null : document.body);

  return { portalTarget, dir: dialogLayer ? undefined : dir };
}
