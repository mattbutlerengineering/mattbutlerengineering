import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Input,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  TextArea,
} from "@mattbutlerengineering/rialto";
import {
  EVENT_REQUEST_BUDGET_BANDS,
  EVENT_REQUEST_STATUSES,
  eventEndMinute,
} from "@mbe/types/schemas";
import type {
  EventPipelineSummary,
  EventRequestBody,
  EventRequestStatus,
  EventRequestSummary,
} from "@mbe/types/schemas";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { isValidGuestEmail } from "../components/booking-widget/guest-email.js";
import { useVenue } from "../contexts/VenueContext.js";
import {
  useCreateEventRequest,
  useEventPipeline,
  useEventRequests,
} from "../hooks/useEventRequests.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { venueDate } from "../utils/service-day.js";
import { useUnsavedChanges } from "../hooks/useUnsavedChanges.js";
import styles from "./EventsPage.module.css";

const PAGE_SIZE = 25;
const ALL = "ALL";

/** Requests waiting on the venue stand out, the rest are neutral. */
export function EventStatusBadge({ status }: { status: EventRequestStatus }) {
  const { t } = useTranslation();
  const awaitsVenue = status === "NEW" || status === "CHANGES_REQUESTED";
  return <Badge variant={awaitsVenue ? "accent" : "neutral"}>{t(`events.status.${status}`)}</Badge>;
}

function formatTimeRange(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
  formatLocalTime: (hhmm: string) => string
): string | null {
  if (!startTime) return null;
  if (!endTime) return formatLocalTime(startTime);
  return `${formatLocalTime(startTime)} – ${formatLocalTime(endTime)}`;
}

function PipelineSummaryBar({ pipeline }: { pipeline: EventPipelineSummary }) {
  const { t } = useTranslation();
  const { formatMoney } = useVenueFormat();
  // A request has no price until the venue proposes one.
  const amount = (cents: number) =>
    cents > 0 && (
      <Text variant="label" color="primary">
        {formatMoney(cents)}
      </Text>
    );

  return (
    <section className={styles.pipeline} aria-label={t("events.pipeline.label")}>
      <Card>
        <div className={styles.pipelineGrid}>
          <div className={styles.pipelineStat}>
            <Text variant="caption" color="secondary">
              {t("events.pipeline.new", { count: pipeline.newCount })}
            </Text>
            {amount(pipeline.newRevenueCents)}
          </div>
          <div className={styles.pipelineStat}>
            <Text variant="caption" color="secondary">
              {t("events.pipeline.proposed", { count: pipeline.proposedCount })}
            </Text>
            {amount(pipeline.proposedRevenueCents)}
          </div>
          <div className={styles.pipelineStat}>
            <Text variant="caption" color="secondary">
              {t("events.pipeline.accepted", { count: pipeline.acceptedCount })}
            </Text>
            {amount(pipeline.acceptedRevenueCents)}
          </div>
          <div className={styles.pipelineStat}>
            <Text variant="caption" color="secondary">
              {t("events.pipeline.total")}
            </Text>
            {amount(pipeline.totalRevenueCents)}
          </div>
        </div>
      </Card>
    </section>
  );
}

interface NewEventInquiryDialogProps {
  open: boolean;
  venueId: string;
  onClose: () => void;
}

function NewEventInquiryDialog({ open, venueId, onClose }: NewEventInquiryDialogProps) {
  const { t } = useTranslation();
  const createRequest = useCreateEventRequest();
  const { selectedVenue } = useVenue();
  const today = venueDate(new Date(), selectedVenue?.ianaTimezone);
  const [guestName, setGuestName] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [partySize, setPartySize] = useState("12");
  const [requestedDate, setRequestedDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [occasion, setOccasion] = useState("");
  const [budgetBand, setBudgetBand] = useState("");
  const [notes, setNotes] = useState("");
  const hasUnsavedChanges = useUnsavedChanges(
    {
      guestName,
      guestEmail,
      guestPhone,
      partySize,
      requestedDate,
      startTime,
      endTime,
      occasion,
      budgetBand,
      notes,
    },
    open
  );
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const reset = () => {
    setGuestName("");
    setGuestEmail("");
    setGuestPhone("");
    setPartySize("12");
    setRequestedDate("");
    setStartTime("");
    setEndTime("");
    setOccasion("");
    setBudgetBand("");
    setNotes("");
    setError(null);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    const trimmedName = guestName.trim();
    const trimmedEmail = guestEmail.trim();
    const parsedSize = /^\d+$/.test(partySize.trim()) ? Number(partySize) : NaN;
    const trimmedStart = startTime.trim();
    const trimmedEnd = endTime.trim();

    if (!trimmedName) return setError(t("bookingWidget.eventRequest.nameRequired"));
    if (!trimmedEmail || !isValidGuestEmail(trimmedEmail)) {
      return setError(t("bookingWidget.eventRequest.emailInvalid"));
    }
    if (!Number.isInteger(parsedSize) || parsedSize < 1 || parsedSize > 10_000) {
      return setError(t("events.newInquiry.partySizeInvalid"));
    }
    if (!requestedDate) return setError(t("bookingWidget.eventRequest.dateRequired"));
    if (requestedDate < today) return setError(t("bookingWidget.eventRequest.datePast"));
    if (trimmedEnd && !trimmedStart) {
      return setError(t("bookingWidget.eventRequest.startTimeRequired"));
    }
    if (trimmedStart && trimmedEnd && eventEndMinute(trimmedStart, trimmedEnd) === null) {
      return setError(t("bookingWidget.eventRequest.endTimeAfterStart"));
    }

    setError(null);
    const body: EventRequestBody = {
      guestName: trimmedName,
      guestEmail: trimmedEmail,
      partySize: parsedSize,
      requestedDate,
      ...(guestPhone.trim() ? { guestPhone: guestPhone.trim() } : {}),
      ...(trimmedStart ? { startTime: trimmedStart } : {}),
      ...(trimmedEnd ? { endTime: trimmedEnd } : {}),
      ...(occasion.trim() ? { occasion: occasion.trim() } : {}),
      ...(budgetBand
        ? { budgetBand: budgetBand as (typeof EVENT_REQUEST_BUDGET_BANDS)[number] }
        : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    };

    submittingRef.current = true;
    try {
      await createRequest.mutateAsync({ venueId, body });
      handleClose();
    } catch (err) {
      setError(describeApiError(err, t).detail);
    } finally {
      submittingRef.current = false;
    }
  };

  const budgetOptions = [
    { value: "", label: t("bookingWidget.eventRequest.budgetPlaceholder") },
    ...EVENT_REQUEST_BUDGET_BANDS.map((band) => ({
      value: band,
      label: t(`bookingWidget.eventRequest.budgetBands.${band}`),
    })),
  ];

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!createRequest.isPending) handleClose();
      }}
      hasUnsavedChanges={hasUnsavedChanges && !createRequest.isPending}
      title={t("events.newInquiry.title")}
      footer={
        <Stack direction="row" gap="sm" justify="end">
          <Button variant="ghost" onClick={handleClose} disabled={createRequest.isPending}>
            {t("events.newInquiry.cancel")}
          </Button>
          <Button
            variant="primary"
            onClick={() => void handleSubmit()}
            isLoading={createRequest.isPending}
            loadingText={t("events.newInquiry.submitting")}
          >
            {t("events.newInquiry.submit")}
          </Button>
        </Stack>
      }
    >
      <Stack gap="md">
        {error ? (
          <Alert variant="error" title={t("alertTitle.eventRequestFailed")}>
            {error}
          </Alert>
        ) : null}
        <Input
          label={t("events.detail.guest")}
          required
          value={guestName}
          onChange={(e) => setGuestName(e.target.value)}
        />
        <Input
          label={t("events.detail.email")}
          type="email"
          required
          value={guestEmail}
          onChange={(e) => setGuestEmail(e.target.value)}
        />
        <div className={styles.dialogRow}>
          <Input
            label={t("events.detail.phone")}
            type="tel"
            value={guestPhone}
            onChange={(e) => setGuestPhone(e.target.value)}
          />
          <Input
            label={t("events.detail.partySize")}
            type="number"
            inputMode="numeric"
            min={1}
            max={10000}
            required
            value={partySize}
            onChange={(e) => setPartySize(e.target.value)}
          />
        </div>
        <Input
          label={t("events.detail.date")}
          type="date"
          required
          min={today}
          value={requestedDate}
          onChange={(e) => setRequestedDate(e.target.value)}
        />
        <div className={styles.dialogRow}>
          <Input
            label={t("bookingWidget.eventRequest.startTime")}
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
          />
          <Input
            label={t("bookingWidget.eventRequest.endTime")}
            type="time"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
          />
        </div>
        <Input
          label={t("events.detail.occasion")}
          value={occasion}
          onChange={(e) => setOccasion(e.target.value)}
        />
        <Select
          label={t("events.detail.budget")}
          options={budgetOptions}
          value={budgetBand}
          onChange={setBudgetBand}
        />
        <TextArea
          label={t("events.detail.notes")}
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Stack>
    </Dialog>
  );
}

function RequestCard({ request }: { request: EventRequestSummary }) {
  const { t } = useTranslation();
  const { formatLongDateWithYear, formatLocalTime } = useVenueFormat();
  const timeRange = formatTimeRange(request.startTime, request.endTime, formatLocalTime);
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
            {timeRange ? (
              <li>
                <Text variant="caption" color="secondary">
                  {timeRange}
                </Text>
              </li>
            ) : null}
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
 * The Big Table owner inbox (#11811, #12878): the venue's event requests, newest first,
 * pipeline revenue summary, and staff inquiry entry. Server-paginated, filterable by status.
 */
export function EventsPage() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const [status, setStatus] = useState<EventRequestStatus | undefined>(undefined);
  const [page, setPage] = useState(1);
  // A new venue starts at page 1: page 2 of one venue may not exist in another.
  const [prevVenueId, setPrevVenueId] = useState(selectedVenueId);
  if (prevVenueId !== selectedVenueId) {
    setPrevVenueId(selectedVenueId);
    setPage(1);
  }
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  const { data, isLoading, error, refetch } = useEventRequests({
    venueId: selectedVenueId,
    ...(status && { status }),
    page,
    pageSize: PAGE_SIZE,
  });
  const { data: pipeline } = useEventPipeline({ venueId: selectedVenueId });

  const options = [
    { value: ALL, label: t("events.filter.all") },
    ...EVENT_REQUEST_STATUSES.map((value) => ({ value, label: t(`events.status.${value}`) })),
  ];
  const totalPages = data ? Math.max(1, Math.ceil(data.meta.total / data.meta.pageSize)) : 1;
  // Requests that changed status can empty the page on screen: show the last one that exists.
  if (data && page > totalPages) setPage(totalPages);
  const failure = error ? describeApiError(error) : null;

  return (
    <>
      <PageHeader
        title={t("events.title")}
        description={t("events.description")}
        aside={
          selectedVenueId ? (
            <Button variant="primary" onClick={() => setInquiryOpen(true)}>
              {t("events.newInquiry.button")}
            </Button>
          ) : undefined
        }
      />
      <PageBody>
        {pipeline ? <PipelineSummaryBar pipeline={pipeline} /> : null}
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
        ) : null}
        {isLoading && !data ? (
          <SkeletonGroup>
            <Skeleton variant="card" width="100%" height={88} />
          </SkeletonGroup>
        ) : data && data.data.length === 0 ? (
          <EmptyState
            illustration="events"
            heading={t(status ? "events.empty.filteredHeading" : "events.empty.heading")}
            description={t(
              status ? "events.empty.filteredDescription" : "events.empty.description"
            )}
            kind={status ? "no-results" : "first-use"}
            action={
              status ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setStatus(undefined);
                    setPage(1);
                  }}
                >
                  {t("events.empty.clearFilter")}
                </Button>
              ) : undefined
            }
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
        {selectedVenueId ? (
          <NewEventInquiryDialog
            open={inquiryOpen}
            venueId={selectedVenueId}
            onClose={() => setInquiryOpen(false)}
          />
        ) : null}
      </PageBody>
    </>
  );
}

EventsPage.displayName = "EventsPage";
