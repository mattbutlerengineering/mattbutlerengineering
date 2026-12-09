import { Outlet, useLocation } from "react-router";
import { useMainContentFocus } from "./main-content-focus.js";
import { useRouteHead } from "./use-route-head.js";

/** Pathless parent of the route tree so demos, privacy and the showcase share one head. */
export function RouteHead() {
  useRouteHead();
  const { pathname, hash } = useLocation();
  // Not on the first load. Both shells used to focus #main-content on mount,
  // so a fresh document's first Tab skipped the skip link. Client navigations
  // still move focus once the next page has replaced its fallback.
  useMainContentFocus(pathname, hash);
  return <Outlet />;
}
