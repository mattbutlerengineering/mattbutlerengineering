import { Navigate, Outlet, useLocation } from "react-router";
import { useMainContentFocus } from "./main-content-focus.js";
import { useRouteHead } from "./use-route-head.js";

/**
 * Matches the file name of a prerendered shell: `privacy.html` is `/privacy`,
 * `demos/index.html` is `/demos`.
 */
const HTML_FILE_SUFFIX = /(\/index)?\.html$/;

/** Pathless parent of the route tree so demos, privacy and the showcase share one head. */
export function RouteHead() {
  useRouteHead();
  const { pathname, search, hash } = useLocation();
  // Not on the first load. Both shells used to focus #main-content on mount,
  // so a fresh document's first Tab skipped the skip link. Client navigations
  // still move focus once the next page has replaced its fallback.
  useMainContentFocus(pathname, hash);
  // Lighthouse audits the dist by file name. Left alone, that name matches the
  // `*` route, whose noindex overwrites the prerendered head (#11642).
  if (HTML_FILE_SUFFIX.test(pathname)) {
    // A leading `//` reads as another origin, which <Navigate> throws on.
    const cleanPath = pathname.replace(HTML_FILE_SUFFIX, "").replace(/\/{2,}/g, "/") || "/";
    return <Navigate to={{ pathname: cleanPath, search, hash }} replace />;
  }
  return <Outlet />;
}
