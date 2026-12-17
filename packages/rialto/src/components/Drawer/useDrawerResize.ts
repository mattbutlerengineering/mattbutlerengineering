import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  DRAWER_MIN_WIDTH,
  DRAWER_RESIZE_MIN_VIEWPORT,
  DRAWER_RESIZE_STEP,
  clampDrawerWidth,
  defaultDrawerWidth,
  drawerMaxWidth,
  readStoredDrawerWidth,
  writeStoredDrawerWidth,
} from "./drawer-resize";

interface DragState {
  readonly startX: number;
  readonly startWidth: number;
  readonly lastWidth: number;
}

interface UseDrawerResizeOptions {
  readonly open: boolean;
  readonly side: "right" | "left" | "bottom";
  readonly dir: "ltr" | "rtl";
  /** localStorage key. Omit to leave the drawer fixed-width. */
  readonly storageKey: string | undefined;
  readonly panelRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Width state for a resizable side drawer: a width in px (null = the CSS default),
 * restored from localStorage on open and clamped to the viewport.
 */
export function useDrawerResize({ open, side, dir, storageKey, panelRef }: UseDrawerResizeOptions) {
  const [viewport, setViewport] = useState(() =>
    typeof window === "undefined" ? 1024 : window.innerWidth
  );
  // undefined: not touched since mount, so the stored width applies. null: reset to default.
  const [override, setOverride] = useState<number | null | undefined>(undefined);
  const drag = useRef<DragState | null>(null);

  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const enabled =
    Boolean(storageKey) && side !== "bottom" && viewport >= DRAWER_RESIZE_MIN_VIEWPORT;
  const wanted =
    override !== undefined
      ? override
      : open && storageKey
        ? readStoredDrawerWidth(storageKey)
        : null;
  const width = enabled && wanted !== null ? clampDrawerWidth(wanted, viewport) : null;
  const valueNow = width ?? defaultDrawerWidth(viewport);

  // Physical x direction that grows the panel: the handle sits on the panel's inner edge.
  const growSign = (side === "right") === (dir === "ltr") ? -1 : 1;

  const commit = (next: number) => {
    const clamped = clampDrawerWidth(next, viewport);
    setOverride(clamped);
    if (storageKey) writeStoredDrawerWidth(storageKey, clamped);
  };

  const reset = () => {
    setOverride(null);
    if (storageKey) writeStoredDrawerWidth(storageKey, null);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    let next: number | null = null;
    if (event.key === "ArrowLeft") next = valueNow - growSign * DRAWER_RESIZE_STEP;
    else if (event.key === "ArrowRight") next = valueNow + growSign * DRAWER_RESIZE_STEP;
    else if (event.key === "Home") next = DRAWER_MIN_WIDTH;
    else if (event.key === "End") next = drawerMaxWidth(viewport);
    if (next === null) return;
    event.preventDefault();
    commit(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    const measured = panelRef.current?.getBoundingClientRect().width ?? 0;
    const startWidth = measured > 0 ? measured : valueNow;
    drag.current = { startX: event.clientX, startWidth, lastWidth: startWidth };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const state = drag.current;
    if (!state) return;
    const next = clampDrawerWidth(
      state.startWidth + growSign * (event.clientX - state.startX),
      viewport
    );
    drag.current = { ...state, lastWidth: next };
    setOverride(next);
  };

  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const state = drag.current;
    drag.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (state && storageKey) writeStoredDrawerWidth(storageKey, state.lastWidth);
  };

  return {
    enabled,
    width,
    valueNow,
    valueMin: DRAWER_MIN_WIDTH,
    valueMax: drawerMaxWidth(viewport),
    handlers: { onKeyDown, onPointerDown, onPointerMove, onPointerUp, onDoubleClick: reset },
  };
}
