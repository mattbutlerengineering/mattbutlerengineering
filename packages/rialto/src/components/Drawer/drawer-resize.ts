/** Width limits and persistence for a resizable Drawer (#12618). Pure helpers, no React. */

export const DRAWER_MIN_WIDTH = 320;
const DRAWER_MAX_WIDTH = 720;
export const DRAWER_RESIZE_STEP = 16;
/** The unresized right/left drawer width: `min(400px, 100vw - 48px)`. */
const DRAWER_DEFAULT_WIDTH = 400;
/** Below this viewport width the drawer keeps its fixed, near-full-width layout. */
export const DRAWER_RESIZE_MIN_VIEWPORT = 600;

/** `min(720px, 60vw)`, never below the minimum. */
export function drawerMaxWidth(viewportWidth: number): number {
  return Math.max(DRAWER_MIN_WIDTH, Math.min(DRAWER_MAX_WIDTH, Math.floor(viewportWidth * 0.6)));
}

export function clampDrawerWidth(width: number, viewportWidth: number): number {
  return Math.round(Math.min(drawerMaxWidth(viewportWidth), Math.max(DRAWER_MIN_WIDTH, width)));
}

/** The width an unresized drawer shows at this viewport width. */
export function defaultDrawerWidth(viewportWidth: number): number {
  return Math.min(DRAWER_DEFAULT_WIDTH, viewportWidth - 48);
}

/** The stored width, or null when absent, unparseable or storage is unavailable. */
export function readStoredDrawerWidth(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Stores the width; null removes it. A blocked or full store is ignored: the width still applies this session. */
export function writeStoredDrawerWidth(key: string, width: number | null): boolean {
  try {
    if (width === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, String(width));
    return true;
  } catch {
    // Storage unavailable (private mode, quota): the resize works for this session only.
    return false;
  }
}
