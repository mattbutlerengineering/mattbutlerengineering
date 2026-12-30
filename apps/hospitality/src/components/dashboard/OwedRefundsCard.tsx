import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Card, Text } from "@mattbutlerengineering/rialto";
import { ErrorRetryBanner } from "../ErrorRetryBanner";
import { useOwedRefunds } from "../../hooks/useDeposits.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { formatCurrencyFromCents } from "../../utils/format.js";
import styles from "./OwedRefundsCard.module.css";

/** The bookings whose guest never got a deposit refund (#15137). Hidden when nobody is owed. */
export function OwedRefundsCard({ venueId }: { readonly venueId: string | null }) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const { data, error, refetch } = useOwedRefunds(venueId);

  if (error) {
    const failure = describeApiError(error);
    return (
      <ErrorRetryBanner
        title={t("home.owedRefunds.loadFailed")}
        error={failure.detail}
        details={failure.raw}
        onRetry={refetch}
      />
    );
  }
  if (!data?.length) return null;

  return (
    <Card title={t("home.owedRefunds.title")}>
      <ul className={styles.list}>
        {data.map((refund) => (
          <li key={refund.reservationId} className={styles.item}>
            <Link
              className={styles.link}
              to={`/timeline?date=${refund.date}&selected=${refund.reservationId}`}
            >
              {t("home.owedRefunds.booking", {
                guest: refund.guestName ?? t("home.owedRefunds.guestUnnamed"),
                date: fmt.formatCalendarDate(refund.date, { month: "short", day: "numeric" }),
              })}
            </Link>
            <Text variant="body">
              {formatCurrencyFromCents(refund.refundOwedCents, refund.currency, fmt.locale)}
            </Text>
          </li>
        ))}
      </ul>
    </Card>
  );
}
