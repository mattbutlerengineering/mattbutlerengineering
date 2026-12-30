import type { ManagedVenueAddress } from "@mbe/api-client";
import { Text } from "@mattbutlerengineering/rialto";
import { useTranslation } from "react-i18next";
import { buildDirectionsUrl } from "../../utils/directions-url.js";
import styles from "./VenueLocation.module.css";

/** "1 Market St, Portland, OR 97201". */
function addressLine(address: ManagedVenueAddress): string {
  const { line1, line2, city, region, postalCode } = address;
  return [line1, line2, city, `${region} ${postalCode}`].filter(Boolean).join(", ");
}

/** Where the venue is and how to get there; without a saved address the link searches its name. */
export function VenueLocation({
  venueName,
  address,
}: {
  venueName: string;
  address: ManagedVenueAddress | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.location}>
      {address && <Text variant="body">{addressLine(address)}</Text>}
      <a
        className={styles.directions}
        href={buildDirectionsUrl(venueName, address)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t("manageReservation.nightOf.directionsLabel", { venue: venueName })}
      >
        {t("manageReservation.nightOf.directions")}
      </a>
    </div>
  );
}
