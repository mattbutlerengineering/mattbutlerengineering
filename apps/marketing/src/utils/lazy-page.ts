import { lazy, type ComponentType } from "react";

/**
 * React.lazy for a route page that is a named export.
 *
 * installPreloadErrorReload calls preventDefault() on `vite:preloadError`, so
 * when a deploy leaves a tab on a dead chunk Vite's preload helper resolves the
 * import with `undefined` while the reload is in flight. Reading the page off
 * that threw and crashed the route first. A never-settling promise keeps the
 * Suspense fallback up until the reload replaces the page.
 */
export function lazyPage<K extends string, P extends object>(
  load: () => Promise<Record<K, ComponentType<P>> | undefined>,
  name: K
) {
  return lazy(async () => {
    const module = await load();
    if (!module) return new Promise<never>(() => undefined);
    return { default: module[name] };
  });
}
