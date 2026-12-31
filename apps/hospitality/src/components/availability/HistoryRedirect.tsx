import { Navigate } from "react-router";
import { useVenue } from "../../contexts/VenueContext.js";
import { availabilityHistoryPath } from "./availability-address.js";

/** An old link to the History page: Activity, showing this venue's availability changes. */
export function HistoryRedirect() {
  const { selectedVenueId } = useVenue();
  return <Navigate to={availabilityHistoryPath(selectedVenueId)} replace />;
}
