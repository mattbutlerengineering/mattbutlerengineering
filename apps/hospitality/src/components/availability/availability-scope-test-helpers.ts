import type { AvailabilityScope } from "../../hooks/useAvailabilityScope.js";
import { currentServiceDate } from "../../utils/current-service-date.js";

/** The scope's fields with the discriminant loosened, for a test to override one at a time. */
export type ScopeFields = Pick<AvailabilityScope, keyof AvailabilityScope>;

type Derived = "serviceDate" | "refreshError";
type Given = Omit<ScopeFields, Derived> & Partial<Pick<ScopeFields, Derived>>;

/** Which read the other fields describe: a test names only what it changes. */
function loadOf({ venueId, load, state }: Given): ScopeFields["load"] {
  if (venueId === null) return "noVenue";
  return load === "ready" && state === null ? "loading" : load;
}

/**
 * A page test's scope, as the layout would hand it down: the service date is read from the
 * config, nothing has failed to refresh, and a null venue is `noVenue`.
 */
export function testScope(given: Given): AvailabilityScope {
  const { state, timezone } = given;
  const serviceDate =
    state && timezone ? currentServiceDate(state.config, timezone, new Date()) : null;
  return {
    serviceDate,
    refreshError: null,
    ...given,
    load: loadOf(given),
  } as AvailabilityScope;
}
