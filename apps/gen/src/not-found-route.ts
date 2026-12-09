import { useMatches } from "react-router";

/**
 * The `handle` of Gen's catch-all route. `App` reads it so a signed-out
 * visitor on an unknown URL sees the not-found page instead of the landing.
 * Same idea as hospitality's `NOT_FOUND_ROUTE_HANDLE`.
 */
export const NOT_FOUND_ROUTE_HANDLE: Readonly<{ notFound: true }> = Object.freeze({
  notFound: true,
});

function isNotFoundHandle(handle: unknown): boolean {
  return (
    typeof handle === "object" &&
    handle !== null &&
    (handle as { notFound?: unknown }).notFound === true
  );
}

/** True when the URL matched only the catch-all. Needs a data router. */
export function useIsNotFoundRoute(): boolean {
  return useMatches().some((match) => isNotFoundHandle(match.handle));
}
