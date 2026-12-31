import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  DateRangePicker,
  EmptyState,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Tag,
  Text,
  useToast,
  type DateRangeValue,
} from "@mattbutlerengineering/rialto";
import { useAuth } from "@mbe/auth/react";
import type { AvailabilityChangeEntry, AvailabilityChangesQuery, TeamRole } from "@mbe/types";
import {
  useAvailabilityChanges,
  useRevertAvailabilityChange,
} from "../../hooks/useAvailability.js";
import { useAvailabilityConfigV2 } from "../../hooks/useAvailabilityV2.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { changeSummaryText } from "./change-summary-text.js";
import { PageBody } from "../PageBody.js";
import { PageHeader } from "../PageHeader.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { reportRevertFailure } from "./stranded-revert.js";
import { useFocusAfter } from "../../hooks/useFocusAfter.js";
import styles from "./AvailabilityHistoryPage.module.css";

/** Entries per page; "Show more" reads the next page. */
const PAGE_SIZE = 25;

const ALL = "all";
const ME = "me";

export interface AvailabilityHistoryPageProps {
  readonly venueId: string;
  /** `undefined` while the Team read is in flight; only a Manager is offered Revert. */
  readonly viewerRole: TeamRole | undefined;
  /** Open the calendar's drawer for a service date. */
  readonly onOpenDay: (date: string) => void;
  /** Open the unified venue activity timeline filtered to availability changes. */
  readonly onViewAllActivity?: () => void;
}

interface EntryRowProps {
  readonly entry: AvailabilityChangeEntry;
  readonly mine: boolean;
  readonly canRevert: boolean;
  readonly reverting: boolean;
  readonly onRevert: (id: string) => void;
  readonly onOpenDay: (date: string) => void;
}

function EntryRow({ entry, mine, canRevert, reverting, onRevert, onOpenDay }: EntryRowProps) {
  const { t } = useTranslation();
  const format = useVenueFormat();
  const when = format.formatInstant(entry.at, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <li className={styles.entry}>
      <Text variant="body" color="primary">
        {changeSummaryText(entry, format, t)}
      </Text>
      <Text variant="caption" color="secondary">
        {t("availability.history.byWhen", {
          who: mine
            ? t("availability.history.you")
            : (entry.actorName ?? t("availability.history.teammate")),
          when,
        })}
      </Text>
      {(entry.notifiedGuests || entry.revertedById || entry.inverseVersion === 1) && (
        <div className={styles.tags}>
          {entry.inverseVersion === 1 && <Tag>{t("availability.history.preFoldReadOnly")}</Tag>}
          {entry.notifiedGuests && <Tag>{t("availability.history.guestsTold")}</Tag>}
          {entry.revertedById && <Tag>{t("availability.history.undone")}</Tag>}
        </div>
      )}
      <div className={styles.actions}>
        {entry.affectedFrom && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onOpenDay(entry.affectedFrom as string)}
          >
            {t("availability.history.viewDay")}
          </Button>
        )}
        {canRevert && entry.revertible && entry.inverseVersion !== 1 && (
          <Button
            variant="secondary"
            size="sm"
            // Not `disabled`: a disabled button drops focus, and the list a refusal opens would
            // then have nowhere to return it to.
            aria-disabled={reverting || undefined}
            className={reverting ? styles.reverting : undefined}
            onClick={() => {
              if (!reverting) onRevert(entry.id);
            }}
          >
            {t("availability.history.revert")}
          </Button>
        )}
      </div>
    </li>
  );
}

/**
 * Availability → History (F12): who changed availability, when and what, newest first, with
 * Revert. A page inside the Availability layout at `availability/history`.
 */
export function AvailabilityHistoryPage(props: AvailabilityHistoryPageProps) {
  const { venueId, viewerRole, onOpenDay, onViewAllActivity } = props;
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);
  const { t } = useTranslation();
  const { toast } = useToast();
  const format = useVenueFormat();
  const { user } = useAuth();
  const revert = useRevertAvailabilityChange();
  const config = useAvailabilityConfigV2({ venueId });

  const [kind, setKind] = useState(ALL);
  const [person, setPerson] = useState(ALL);
  const [range, setRange] = useState<DateRangeValue>({ start: null, end: null });
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const revertingRef = useRef(false);
  const rangeRef = useRef<HTMLDivElement>(null);

  const query: Omit<AvailabilityChangesQuery, "offset"> = {
    limit: PAGE_SIZE,
    ...(kind !== ALL ? { kind } : {}),
    ...(person === ME && user ? { actorId: user.id } : {}),
    // One day picked shows that date in the field, so list that day.
    ...(range.start ? { from: range.start, to: range.end ?? range.start } : {}),
  };
  const history = useAvailabilityChanges({ venueId, query });
  const { items } = history;
  const filtered = kind !== ALL || person !== ALL || range.start !== null;

  const clearRange = () => {
    setRange({ start: null, end: null });
    // The button goes with the range: hand focus to the date field rather than dropping it.
    rangeRef.current?.querySelector("input")?.focus();
  };

  const onRevert = async (changeId: string) => {
    if (!config.data || revertingRef.current) return;
    revertingRef.current = true;
    setRevertingId(changeId);
    try {
      await revert.mutateAsync({ venueId, changeId, expectedVersion: config.data.version });
      toast({ title: t("availability.undo.done"), variant: "success", duration: 5000 });
    } catch (error) {
      reportRevertFailure(error, t, toast, venueId);
    } finally {
      revertingRef.current = false;
      setRevertingId(null);
    }
  };

  const failure = history.error ? describeApiError(history.error) : null;
  const failureBanner = failure && (
    <ErrorRetryBanner
      title={t("availability.history.loadError")}
      error={failure.detail}
      details={failure.raw}
      onRetry={() => void history.retry()}
    />
  );

  let body;
  if (failure && items.length === 0) {
    body = failureBanner;
  } else if (history.isLoading) {
    body = (
      <SkeletonGroup>
        <Skeleton variant="text" lines={4} />
      </SkeletonGroup>
    );
  } else if (items.length === 0) {
    body = (
      <EmptyState
        heading={filtered ? t("availability.history.noMatch") : t("availability.history.empty")}
        headingLevel={3}
      />
    );
  } else {
    body = (
      <Stack gap="md">
        <ol className={styles.list}>
          {items.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              mine={user?.id === entry.actorId}
              canRevert={viewerRole === "manager" && config.data != null}
              reverting={revertingId === entry.id}
              onRevert={(id) => void onRevert(id)}
              onOpenDay={onOpenDay}
            />
          ))}
        </ol>
        {/* What was read stays: only the page that failed is asked for again. */}
        {failureBanner}
        {history.hasMore && !failure && (
          <Button
            variant="secondary"
            onClick={() => void history.showMore()}
            isLoading={history.isLoadingMore}
          >
            {t("availability.history.showMore")}
          </Button>
        )}
      </Stack>
    );
  }

  return (
    <div data-testid="history-page">
      <PageHeader
        width="form"
        title={t("availability.history.title")}
        aside={
          onViewAllActivity ? (
            <Button variant="secondary" size="sm" onClick={onViewAllActivity}>
              {t("availability.history.viewAllActivity")}
            </Button>
          ) : undefined
        }
      />
      <PageBody width="form">
        <Stack gap="md">
          <div className={styles.filters}>
            <Select
              label={t("availability.history.typeLabel")}
              value={kind}
              onChange={setKind}
              options={[
                { value: ALL, label: t("availability.history.typeAll") },
                { value: "config", label: t("availability.history.typeConfig") },
                { value: "closure", label: t("availability.history.typeClosure") },
                { value: "reopen", label: t("availability.history.typeReopen") },
                { value: "tonight", label: t("availability.history.typeTonight") },
                { value: "tonight_end", label: t("availability.history.typeTonightEnded") },
                { value: "revert", label: t("availability.history.typeRevert") },
              ]}
            />
            <Select
              label={t("availability.history.personLabel")}
              value={person}
              onChange={setPerson}
              options={[
                { value: ALL, label: t("availability.history.personAll") },
                { value: ME, label: t("availability.history.personMe") },
              ]}
            />
            <DateRangePicker
              ref={rangeRef}
              label={t("availability.history.rangeLabel")}
              placeholder={t("availability.history.rangePlaceholder")}
              locale={format.locale}
              value={range}
              onChange={setRange}
            />
            {range.start !== null && (
              <Button
                variant="secondary"
                size="sm"
                className={styles.clearRange}
                onClick={clearRange}
              >
                {t("availability.history.rangeClear")}
              </Button>
            )}
          </div>
          {body}
        </Stack>
      </PageBody>
    </div>
  );
}
