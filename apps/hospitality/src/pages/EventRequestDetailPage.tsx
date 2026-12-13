import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { Button, Card, Skeleton, SkeletonGroup, Text } from "@mattbutlerengineering/rialto";
import type { EventRequestSummary } from "@mbe/types/schemas";
import { ProposalBuilder } from "../components/events/ProposalBuilder.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageHeader } from "../components/PageHeader.js";
import { useVenue } from "../contexts/VenueContext.js";
import { useEventRequest } from "../hooks/useEventRequests.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { formatInstant, formatLongDateWithYear } from "../utils/format.js";
import { EventStatusBadge } from "./EventsPage.js";
import styles from "./EventRequestDetailPage.module.css";

function isNotFound(error: unknown): boolean {
  return (error as { statusCode?: unknown } | null)?.statusCode === 404;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.field}>
      <Text as="dt" variant="caption" color="secondary">
        {label}
      </Text>
      <Text as="dd" variant="body">
        {value}
      </Text>
    </div>
  );
}

function Fields({ request }: { request: EventRequestSummary }) {
  const { t } = useTranslation();
  const none = t("events.detail.none");
  const budget = request.budgetBand
    ? t(`bookingWidget.eventRequest.budgetBands.${request.budgetBand}`, {
        defaultValue: request.budgetBand,
      })
    : none;
  return (
    <Card>
      <dl className={styles.fields}>
        <Field label={t("events.detail.email")} value={request.guestEmail} />
        <Field label={t("events.detail.phone")} value={request.guestPhone ?? none} />
        <Field label={t("events.detail.partySize")} value={String(request.partySize)} />
        <Field
          label={t("events.detail.date")}
          value={formatLongDateWithYear(request.requestedDate)}
        />
        <Field label={t("events.detail.occasion")} value={request.occasion ?? none} />
        <Field label={t("events.detail.budget")} value={budget} />
        <Field label={t("events.detail.notes")} value={request.notes ?? none} />
        <Field
          label={t("events.detail.received")}
          value={formatInstant(request.createdAt, { dateStyle: "medium", timeStyle: "short" })}
        />
      </dl>
    </Card>
  );
}

/** One event request, in full (The Big Table owner inbox, #11811). */
export function EventRequestDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { selectedVenueId } = useVenue();
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);
  const { data, isLoading, error, refetch } = useEventRequest({ venueId: selectedVenueId, id });
  const [building, setBuilding] = useState(false);

  const back = (
    <Link to="/events" className={styles.back}>
      {t("events.detail.back")}
    </Link>
  );

  if (error) {
    const failure = describeApiError(error);
    return (
      <div className={styles.page}>
        {back}
        {isNotFound(error) ? (
          <Text variant="body" color="secondary">
            {t("events.detail.notFound")}
          </Text>
        ) : (
          <ErrorRetryBanner
            title={t("events.detail.loadFailed")}
            error={failure.detail}
            details={failure.raw}
            onRetry={() => void refetch()}
          />
        )}
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div className={styles.page}>
        {back}
        <SkeletonGroup>
          <Skeleton variant="card" width="100%" height={160} />
        </SkeletonGroup>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title={data.guestName}
        aside={
          <>
            <EventStatusBadge status={data.status} />
            {building ? null : (
              <Button variant="primary" onClick={() => setBuilding(true)}>
                {t("events.buildProposal")}
              </Button>
            )}
          </>
        }
      />
      <Fields request={data} />
      {building && selectedVenueId ? (
        <ProposalBuilder request={data} venueId={selectedVenueId} />
      ) : null}
    </div>
  );
}

EventRequestDetailPage.displayName = "EventRequestDetailPage";
