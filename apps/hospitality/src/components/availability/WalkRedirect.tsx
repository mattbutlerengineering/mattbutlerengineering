import { Navigate, useLocation } from "react-router";
import { availabilityPath, readExplainAddress } from "./availability-address.js";

/** Where the walk's own page used to start when its address named no time. */
const DEFAULT_TIME = "19:00";

/** An old link to the walk's own page: Explain this day, with the same request open. */
export function WalkRedirect() {
  const { date, time, partySize, channel } = readExplainAddress(useLocation());
  const to = availabilityPath({
    view: "explain",
    ...(date && { date }),
    partySize,
    time: time ?? DEFAULT_TIME,
    channel,
  });
  return <Navigate to={to} replace />;
}
