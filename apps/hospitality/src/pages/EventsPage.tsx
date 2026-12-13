import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Select,
  Skeleton,
  SkeletonGroup,
  Text,
} from "@mattbutlerengineering/rialto";
import { EVENT_REQUEST_STATUSES } from "@mbe/types/schemas";
import type { EventRequestStatus, EventRequestSummary } from "@mbe/types/schemas";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageHeader } from "../components/PageHeader.js";
import { useVenue } from "../contexts/VenueContext.js";
import { useEventRequests } from "../hooks/useEventRequests.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { formatLongDateWithYear } from "../utils/format.js";
import styles from "./EventsPage.module.css";

const PAGE_SIZE = 25;
const ALL = "ALL";

/** The wire status value on a badge: new requests stand out, the rest are neutral. */
export function EventStatusBadge({ status }: { status: EventRequestStatus }) {
  const { t } = useTranslation();
  return (
    <Badge variant={status === "NEW" ? "accent" : "neutral"}>{t(`events.status.${status}`)}</Badge>
  );
}

function RequestCard({ request }: { request: EventRequestSummary }) {
  const { t } = useTranslation();
  return (
    <li>
      <Card>
        <Link to={`/events/${encodeURIComponent(request.id)}`} className={styles.link}>
          <div className={styles.headline}>
            <Text variant="label" color="primary">
              {request.guestName}
            </Text>
            <EventStatusBadge status={request.status} />
          </div>
          <ul className={styles.facts}>
            <li>
              <Text variant="caption" color="secondary">
                {t("events.row.partySize", { count: request.partySize })}
              </Text>
            </li>
            <li>
              <Text variant="caption" color="secondary">
                {formatLongDateWithYear(request.requestedDate)}
              </Text>
            </li>
            {request.occasion && (
              <li>
                <Text variant="caption" color="secondary">
                  {request.occasion}
                </Text>
              </li>
            )}
            {request.budgetBand && (
              <li>
                <Text variant="caption" color="secondary">
                  {t(`bookingWidget.eventRequest.budgetBands.${request.budgetBand}`, {
                    defaultValue: request.budgetBand,
                  })}
                </Text>
              </li>
            )}
          </ul>
        </Link>
      </Card>
    </li>
  );
}

/**
 * The Big Table owner inbox (#11811): the venue's event requests, newest first, each linking
 * to its detail. Server-paginated, filterable by status.
 */
export function EventsPage() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const [status, setStatus] = useState<EventRequestStatus | undefined>(undefined);
  const [page, setPage] = useState(1);
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  const { data, isLoading, error, refetch } = useEventRequests({
    venueId: selectedVenueId,
    ...(status && { status }),
    page,
    pageSize: PAGE_SIZE,
  });

  const options = [
    { value: ALL, label: t("events.filter.all") },
    ...EVENT_REQUEST_STATUSES.map((value) => ({ value, label: t(`events.status.${value}`) })),
  ];
  const totalPages = data ? Math.max(1, Math.ceil(data.meta.total / data.meta.pageSize)) : 1;
  const failure = error ? describeApiError(error) : null;

  return (
    <div className={styles.page}>
      <PageHeader title={t("events.title")} description={t("events.description")} />
      <div className={styles.filter}>
        <Select
          label={t("events.filter.label")}
          options={options}
          value={status ?? ALL}
          onChange={(value) => {
            setStatus(value === ALL ? undefined : (value as EventRequestStatus));
            setPage(1);
          }}
        />
      </div>
      {failure ? (
        <ErrorRetryBanner
          title={t("events.loadFailed")}
          error={failure.detail}
          details={failure.raw}
          onRetry={() => void refetch()}
        />
      ) : isLoading && !data ? (
        <SkeletonGroup>
          <Skeleton variant="card" width="100%" height={88} />
        </SkeletonGroup>
      ) : data && data.data.length === 0 ? (
        <EmptyState
          heading={t("events.empty.heading")}
          description={t("events.empty.description")}
        />
      ) : (
        data && (
          <div className={styles.body}>
            <ul className={styles.list}>
              {data.data.map((request) => (
                <RequestCard key={request.id} request={request} />
              ))}
            </ul>
            {totalPages > 1 && (
              <nav className={styles.pager} aria-label={t("events.pager.label")}>
                <Button
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((current) => current - 1)}
                >
                  {t("events.pager.previous")}
                </Button>
                <Text variant="caption" color="secondary">
                  {t("events.pager.position", { page: data.meta.page, total: totalPages })}
                </Text>
                <Button
                  variant="secondary"
                  disabled={page >= totalPages}
                  onClick={() => setPage((current) => current + 1)}
                >
                  {t("events.pager.next")}
                </Button>
              </nav>
            )}
          </div>
        )
      )}
    </div>
  );
}

EventsPage.displayName = "EventsPage";
