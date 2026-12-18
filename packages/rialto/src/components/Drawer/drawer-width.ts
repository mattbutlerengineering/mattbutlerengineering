export const DEFAULT_DRAWER_WIDTH = 400;
export const MIN_DRAWER_WIDTH = 320;

export function maxDrawerWidth(viewport: number): number {
  return Math.min(720, Math.floor(viewport * 0.6));
}

export function clampDrawerWidth(width: number, viewport: number): number {
  return Math.max(MIN_DRAWER_WIDTH, Math.min(maxDrawerWidth(viewport), Math.round(width)));
}

export function readDrawerWidth(key: string): number | null {
  try {
    const width = Number(window.localStorage.getItem(key));
    return Number.isFinite(width) && width >= MIN_DRAWER_WIDTH ? width : null;
  } catch {
    return null;
  }
}

export function writeDrawerWidth(key: string, width: number | null): boolean {
  try {
    if (width === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, String(width));
    return true;
  } catch {
    // The open drawer can still resize when the browser disallows storage.
    return false;
  }
}
