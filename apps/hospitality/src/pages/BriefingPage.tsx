import { useState, useMemo, useCallback, useId } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  SegmentedControl,
  Skeleton,
  SkeletonGroup,
  Stack,
  Tag,
  Text,
} from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useStaffTonight } from "../hooks/useStaffTonight.js";
import { useBriefing, type BriefingEntry } from "../hooks/useBriefing.js";
import { useSSEEventFeed } from "../hooks/useSSESync.js";
import { useStatusMessage } from "../hooks/useStatusMessage.js";
import { useViewport } from "../hooks/useViewport.js";
import { blocksPage } from "../lib/blocks-page.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { formatWallHour, formatWallHourRange } from "../utils/format.js";
import { ordinalVisitLabel, thisVisitNumber } from "../i18n/ordinal-visit.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { minutesOfDayIn, venueDate } from "../utils/service-day.js";
import { occasionText, seatingText } from "../utils/booking-wishes.js";
import { specialRequestsText } from "../utils/reservation-display.js";
import {
  dietaryRestrictionText,
  getSegmentLabel,
  getSegmentVariant,
  isAllergyTag,
  segmentText,
} from "../components/crm/guest-signals.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { RefreshFailedBanner } from "../components/RefreshFailedBanner.js";
import { LiveStatus } from "../components/LiveStatus.js";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { PreServiceNudges } from "../components/PreServiceNudges.js";
import styles from "./BriefingPage.module.css";

/* ── Time slot segments ─────────────────────────── */

/**
 * Bucket boundaries as local 24h hours. `segmentForHour` and the filter labels
 * below are both derived from these, so the wording cannot drift from the
 * bucketing again (#5276): the labels used to read "Dinner (6–8 PM)" / "Late
 * (after 8 PM)" against an 18:00–20:59 / ≥21:00 split, so a Host filtering
 * Late at 20:30 got "No late seatings tonight." while a 20:30 party sat on the
 * book under Dinner. ux.md:89 owns the split; only the printed hours were wrong.
 */
const EARLY_END_HOUR = 18;
const LATE_START_HOUR = 21;

/**
 * `compact` (a phone) prints each boundary without the bucket name: four long labels overflow a
 * 375px segmented control and cut the last one off (#10234). The full label stays the accessible
 * name there, so a screen reader still hears the period ("Dinner (6–9 PM)", #10238).
 */
function timeSegments(t: TFunction, locale: string, compact: boolean) {
  const early = { hour: formatWallHour(EARLY_END_HOUR, locale) };
  const dinner = { range: formatWallHourRange(EARLY_END_HOUR, LATE_START_HOUR, locale) };
  const late = { hour: formatWallHour(LATE_START_HOUR, locale) };
  const all = { id: "all", label: t("briefing.segments.all") };
  const full = {
    early: t("briefing.segments.early", early),
    dinner: t("briefing.segments.dinner", dinner),
    late: t("briefing.segments.late", late),
  };
  if (!compact) {
    return [
      all,
      { id: "early", label: full.early },
      { id: "dinner", label: full.dinner },
      { id: "late", label: full.late },
    ];
  }
  return [
    all,
    { id: "early", label: t("briefing.segmentsCompact.early", early), ariaLabel: full.early },
    { id: "dinner", label: t("briefing.segmentsCompact.dinner", dinner), ariaLabel: full.dinner },
    { id: "late", label: t("briefing.segmentsCompact.late", late), ariaLabel: full.late },
  ];
}

type TimeSegmentId = "all" | "early" | "dinner" | "late";

export type BriefingSegment = "early" | "dinner" | "late";

/**
 * Bucket a local hour of day (0–23) into the door's vocabulary: Early before 18:00,
 * Dinner 18:00–20:59, Late from 21:00 (ux.md Screen 1). Pure; the caller supplies
 * `deviceHour(startTime)` so segment and printed time read the same clock (audit A2).
 */
export function segmentForHour(hour: number): BriefingSegment {
  if (hour < EARLY_END_HOUR) return "early";
  if (hour < LATE_START_HOUR) return "dinner";
  return "late";
}

function segmentForEntry(entry: BriefingEntry, timeZone?: string): BriefingSegment {
  const start = new Date(entry.startTime);
  // After midnight, on the calendar day after the service day: the end of the night.
  if (venueDate(start, timeZone) > entry.date.slice(0, 10)) return "late";
  return segmentForHour(Math.floor(minutesOfDayIn(start, timeZone) / 60));
}

/* ── Loading skeleton ────────────────────────────── */

function BriefingLoadingSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-busy="true">
      <Text as="span" className={styles.srOnly}>
        {t("briefing.loading")}
      </Text>
      <SkeletonGroup>
        <Skeleton variant="card" width="100%" height={120} />
        <Skeleton variant="card" width="100%" height={120} />
        <Skeleton variant="card" width="100%" height={120} />
      </SkeletonGroup>
    </div>
  );
}

/* ── Reservation card ────────────────────────────── */

function BriefingCard({ entry }: { entry: BriefingEntry }) {
  const fmt = useVenueFormat();
  const { t, i18n } = useTranslation();
  const requestsLabelId = useId();
  const profileNotesLabelId = useId();
  const { guest } = entry;
  const requests = specialRequestsText(entry.notes);
  const occasion = occasionText(t, entry.occasion);
  const seating = seatingText(t, entry.seatingPreference);
  const profileNotes = specialRequestsText(guest?.notes);
  const tableNames = entry.joinedTableNames ?? (entry.table ? [entry.table.name] : []);
  const visitNumber = thisVisitNumber(guest, entry.status);
  const segmentLabel = guest ? getSegmentLabel(guest.visitCount, guest.tags) : null;

  return (
    <Card>
      <div className={styles.cardInner}>
        <div className={styles.cardHeader}>
          <Text variant="label" color="primary">
            {fmt.formatTime(entry.startTime)}
          </Text>
          <Badge variant="neutral" size="sm">
            {t("briefing.covers", { count: entry.partySize })}
          </Badge>
          {tableNames.map((name) => (
            <Badge key={name} variant="neutral" size="sm">
              {name}
            </Badge>
          ))}
          {occasion && (
            <Badge variant="accent" size="sm">
              {occasion}
            </Badge>
          )}
        </div>

        <div className={styles.cardBody}>
          <div className={styles.cardHeader}>
            <Text variant="body" color="primary">
              {entry.guestName ?? guest?.name ?? t("briefing.guest")}
            </Text>
            {segmentLabel && (
              <Badge variant={getSegmentVariant(segmentLabel)} size="sm">
                {segmentText(segmentLabel, t)}
              </Badge>
            )}
          </div>
          {visitNumber !== null && (
            <Text variant="caption" color="secondary">
              {ordinalVisitLabel(t, i18n.language, visitNumber)}
            </Text>
          )}
          {seating && (
            <Text variant="caption" color="secondary">
              {t("briefing.prefers", { seating })}
            </Text>
          )}
        </div>

        {guest?.dietaryRestrictions && guest.dietaryRestrictions.length > 0 && (
          <div className={styles.dietary}>
            <Stack direction="row" gap="xs" wrap>
              {guest.dietaryRestrictions.map((restriction) =>
                isAllergyTag(restriction) ? (
                  <Tag key={restriction} variant="error">
                    {t("briefing.allergy", { restriction: dietaryRestrictionText(restriction, t) })}
                  </Tag>
                ) : (
                  <Tag key={restriction} variant="default">
                    {dietaryRestrictionText(restriction, t)}
                  </Tag>
                )
              )}
            </Stack>
          </div>
        )}

        {requests !== null && (
          <Stack gap="2xs" role="group" aria-labelledby={requestsLabelId}>
            <Text id={requestsLabelId} variant="label" color="secondary">
              {t("bookingWidget.specialRequests.label")}
            </Text>
            <Text variant="caption" color="primary" dir="auto" className={styles.requests}>
              {requests}
            </Text>
          </Stack>
        )}

        {profileNotes !== null && profileNotes !== requests && (
          <Stack gap="2xs" role="group" aria-labelledby={profileNotesLabelId}>
            <Text id={profileNotesLabelId} variant="label" color="secondary">
              {t("crm.drawer.notes")}
            </Text>
            <Text variant="caption" color="primary" dir="auto" className={styles.requests}>
              {profileNotes}
            </Text>
          </Stack>
        )}

        {guest?.staffNotes?.map((note) => (
          <Stack key={`${note.createdAt}:${note.text}`} gap="2xs">
            <Text variant="label" color="secondary">
              {t("crm.card.staffNoteOn", {
                date: fmt.formatInstant(note.createdAt, {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                }),
              })}
            </Text>
            <Text variant="caption" color="secondary" dir="auto" className={styles.notes}>
              {note.text}
            </Text>
          </Stack>
        ))}
      </div>
    </Card>
  );
}

/* ── Line-up summary ─────────────────────────────── */

/** The arrival time with the most covers, the earlier one on a tie. */
function busiestArrival(entries: readonly BriefingEntry[]): string {
  const covers = new Map<string, number>();
  for (const { startTime, partySize } of entries) {
    covers.set(startTime, (covers.get(startTime) ?? 0) + partySize);
  }
  return [...covers].sort(([a, m], [b, n]) => n - m || Date.parse(a) - Date.parse(b))[0]![0];
}

/** The list holds pending and confirmed bookings only, so a seated party is not counted. */
function BriefingSummary({ entries }: { entries: readonly BriefingEntry[] }) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const occasions = entries.filter((entry) => occasionText(t, entry.occasion)).length;
  const requests = entries.filter((entry) => specialRequestsText(entry.notes) !== null).length;
  const parts = [
    t("briefing.summary.bookings", { count: entries.length }),
    t("briefing.covers", { count: entries.reduce((sum, entry) => sum + entry.partySize, 0) }),
    // One booking is its own busiest time, and its card says when.
    entries.length > 1 &&
      t("briefing.summary.busiest", { time: fmt.formatTime(busiestArrival(entries)) }),
    occasions > 0 && t("briefing.summary.occasions", { count: occasions }),
    requests > 0 && t("briefing.summary.requests", { count: requests }),
  ];
  return (
    <div data-testid="briefing-summary">
      <Text variant="body" color="primary">
        {parts.filter(Boolean).join(" · ")}
      </Text>
    </div>
  );
}

/* ── Main component ──────────────────────────────── */

export function BriefingPage() {
  const { selectedVenueId } = useVenue();
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const navigate = useNavigate();
  const isPhone = useViewport() === "phone";
  const [searchParams, setSearchParams] = useSearchParams();
  const tonight = useStaffTonight(selectedVenueId);
  // No ?date: the current service day, which trails the calendar date after midnight.
  const dateParam = searchParams.get("date");
  const today = tonight.serviceDate ?? venueDate(new Date(), fmt.timeZone);
  const selectedDate = (dateParam && dateParam.trim() !== "" ? dateParam : null) ?? today;
  const [timeSlot, setTimeSlot] = useState<TimeSegmentId>("all");
  const { status, announce } = useStatusMessage();

  // Subscribe to SSE so reservation events auto-refresh the query via React Query invalidation
  useSSEEventFeed({ maxItems: 0 });

  const {
    data: entries,
    isLoading,
    error: queryError,
    refetch,
  } = useBriefing({
    date: selectedDate,
    venueId: selectedVenueId ?? "",
    enabled: Boolean(selectedVenueId),
  });

  const errorDescription = blocksPage(queryError, entries) ? describeApiError(queryError) : null;
  const dateLabel = fmt.formatServiceDate(selectedDate);

  const handleRetry = useCallback(async () => {
    const result = await refetch();
    if (!result.error) announce(t("briefing.loaded", { date: dateLabel }));
  }, [refetch, announce, dateLabel, t]);

  const displayEntries = entries ?? [];

  const filtered = useMemo(() => {
    if (timeSlot === "all") return displayEntries;
    return displayEntries.filter((entry) => segmentForEntry(entry, fmt.timeZone) === timeSlot);
  }, [displayEntries, timeSlot, fmt.timeZone]);

  const showLoading = isLoading && displayEntries.length === 0;
  const loaded = !isLoading && !errorDescription;

  return (
    <>
      <PageHeader title={t("briefing.title")} description={t("briefing.description")} />
      <LiveStatus status={status} />

      <PageBody>
        {selectedVenueId && <PreServiceNudges venueId={selectedVenueId} />}

        <div className={styles.toolbar}>
          <SegmentedControl
            segments={timeSegments(t, fmt.locale, isPhone)}
            value={timeSlot}
            onChange={(value) => setTimeSlot(value as TimeSegmentId)}
            size="sm"
          />
          <Input
            aria-label={t("briefing.serviceDate")}
            type="date"
            value={selectedDate}
            onChange={(e) => {
              setSearchParams((prev) => {
                const next = new URLSearchParams(prev);
                if (e.target.value) next.set("date", e.target.value);
                else next.delete("date");
                return next;
              });
            }}
          />
        </div>

        {errorDescription && (
          <ErrorRetryBanner
            title={t("briefing.loadError")}
            error={errorDescription.detail}
            details={errorDescription.raw}
            onRetry={handleRetry}
          />
        )}

        {queryError && !errorDescription && (
          <RefreshFailedBanner error={queryError} data={entries} onRetry={handleRetry} />
        )}

        {showLoading && <BriefingLoadingSkeleton />}

        {/* Bookings may have come in since: only a refresh that worked can say there are none. */}
        {loaded && !queryError && displayEntries.length === 0 && (
          <EmptyState
            illustration="briefing"
            variant="flat"
            heading={t("briefing.empty.heading", { date: dateLabel })}
            description={t("briefing.empty.description")}
            action={
              <Button variant="secondary" onClick={() => navigate("/timeline")}>
                {t("briefing.empty.action")}
              </Button>
            }
          />
        )}

        {loaded &&
          !queryError &&
          displayEntries.length > 0 &&
          filtered.length === 0 &&
          timeSlot !== "all" && (
            <EmptyState
              illustration="briefing"
              size="sm"
              variant="flat"
              heading={t(`briefing.noSeatings.${timeSlot}`)}
              description={t("briefing.empty.description")}
            />
          )}

        {loaded && filtered.length > 0 && selectedDate >= today && (
          <BriefingSummary entries={filtered} />
        )}

        {loaded && filtered.length > 0 && (
          <div className={styles.cards}>
            {filtered.map((entry) => (
              <BriefingCard key={entry.id} entry={entry} />
            ))}
          </div>
        )}
      </PageBody>
    </>
  );
}
