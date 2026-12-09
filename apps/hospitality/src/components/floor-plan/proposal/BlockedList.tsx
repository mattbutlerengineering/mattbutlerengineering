import { useTranslation } from "react-i18next";
import { Text } from "@mattbutlerengineering/rialto";
import type { FloorPlanBlocked } from "@mbe/types";
import { useVenueFormat } from "../../../hooks/useVenueFormat.js";
import type { ProposalPanelModel } from "./useProposalReview.js";
import styles from "./FloorPlanProposalPanel.module.css";

/** One booking holding a table: who, when, how many, and a link in a new tab. */
function Booking({ booking }: { readonly booking: FloorPlanBlocked["bookings"][number] }) {
  const { t } = useTranslation();
  const format = useVenueFormat();
  const line = t("floorPlan.proposal.booking", {
    guest: booking.guestName ?? t("floorPlan.proposal.guestUnnamed"),
    date: format.formatCalendarDate(booking.date, {
      weekday: "short",
      month: "short",
      day: "numeric",
    }),
    time: format.formatTime(booking.startTime),
    size: booking.partySize,
  });
  return (
    <li>
      <Text variant="caption">{line}</Text>{" "}
      <a
        className={styles.link}
        href={`${import.meta.env.BASE_URL}timeline?date=${booking.date}&selected=${booking.reservationId}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t("floorPlan.proposal.openReservationLabel", { line })}
      >
        {t("floorPlan.proposal.openReservation")}
      </a>
    </li>
  );
}

/** The tables a booking holds: why each is refused and how to fix it (ADR-044). */
export function BlockedList({ blocked }: { readonly blocked: ProposalPanelModel["blocked"] }) {
  const { t } = useTranslation();
  if (blocked.length === 0) return null;
  const title = t("floorPlan.proposal.blockedTitle", { n: blocked.length });

  return (
    <div role="group" aria-label={title} className={styles.blocked}>
      <Text className={styles.groupTitle}>{title}</Text>
      {blocked.map(({ tableId, tableName: name, reason, bookings, removes }) => {
        const count = bookings.length;
        const seats = reason === "seats_below_party";
        if (reason === "being_booked") {
          return (
            <div key={tableId}>
              <Text>{t("floorPlan.proposal.blockedHeld", { name })}</Text>
              <Text variant="caption" color="secondary">
                {t("floorPlan.proposal.fixHeld", { name })}
              </Text>
            </div>
          );
        }
        return (
          <div key={tableId}>
            <Text>
              {seats
                ? t("floorPlan.proposal.blockedSeats", { name, count })
                : removes
                  ? t("floorPlan.proposal.blockedRemove", { name, count })
                  : t("floorPlan.proposal.blockedChange", { name, count })}
            </Text>
            <ul className={styles.bookings}>
              {bookings.map((booking) => (
                <Booking key={booking.reservationId} booking={booking} />
              ))}
            </ul>
            <Text variant="caption" color="secondary">
              {seats
                ? t("floorPlan.proposal.fixSeats", {
                    name,
                    size: Math.max(...bookings.map((b) => b.partySize)),
                  })
                : t("floorPlan.proposal.fixHasUpcoming", { name })}
            </Text>
          </div>
        );
      })}
    </div>
  );
}
