import { lazy, type ComponentType } from "react";

/**
 * React.lazy for a route page that is a named export.
 *
 * installStaleChunkReload calls preventDefault() on `vite:preloadError`, so
 * when a deploy leaves a tab on a dead chunk Vite's preload helper resolves the
 * import with `undefined` while the reload is in flight. Reading the page off
 * that threw and crashed the route first. A never-settling promise keeps the
 * Suspense fallback up until the reload replaces the page.
 */
// `any` matches React.lazy's own bound: it keeps each page's real props.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<K extends string, M extends Record<K, ComponentType<any>>>(
  load: () => Promise<M | undefined>,
  name: K
) {
  return lazy<M[K]>(async () => {
    const module = await load();
    if (!module) return new Promise<never>(() => undefined);
    return { default: module[name] };
  });
}
