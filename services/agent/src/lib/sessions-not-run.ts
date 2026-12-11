import { createProblemDetails } from "@mbe/types";

/** RFC 7807 body for routes that used to start an agent session (#11757). */
export function sessionsNotRunProblem() {
  return createProblemDetails(
    503,
    "Service Unavailable",
    "Agent sessions are not run by this service"
  );
}
