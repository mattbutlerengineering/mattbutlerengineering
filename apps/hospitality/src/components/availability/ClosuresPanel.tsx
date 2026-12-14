import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Skeleton, SkeletonGroup, Text } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState } from "@mbe/types";
import type { AvailabilityScope } from "../../hooks/useAvailabilityScope.js";
import { useClosureSummaries } from "../../hooks/useClosures.js";
import { useNow } from "../../hooks/useNow.js";
import { useSectionNames } from "../../hooks/useSectionNames.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { minutesOfDayIn } from "../../utils/service-day.js";
import { CallListDialog } from "./CallListDialog.js";
import { useClosureActions } from "./closure-actions.js";
import { ClosureListItem } from "./ClosureListItem.js";
import { closuresList, type ClosureListRow, type EarlierClosureRow } from "./closures-list.js";
import { closureRowDate, closureRowTitle, earlierRowTitle } from "./closures-page-text.js";
import { DATE_FORMAT } from "./rule-subjects.js";
import type { SpecialDateRule } from "./special-dates.js";
import { StrandedBookings } from "./StrandedBookings.js";
import styles from "./ClosuresPanel.module.css";

interface PanelProps {
  readonly venueId: string;
  readonly state: AvailabilityConfigState;
  readonly scope: AvailabilityScope;
}

type Row = ClosureListRow | EarlierClosureRow;

/**
 * The Closures and pauses list (ux.md): what is closed or paused now, what is to come, and refunds
 * still open for what is over. A Manager edits, reopens or resumes; a Host reads and opens the
 * call list.
 */
export function ClosuresPanel({ venueId, state, scope }: PanelProps) {
  const { t } = useTranslation();
  const format = useVenueFormat();
  const now = useNow();
  const summaries = useClosureSummaries({ venueId });
  const sectionNames = useSectionNames(venueId);
  const actions = useClosureActions({ venueId, state, today: scope.today });
  const { rowSave } = actions;
  const [callListFor, setCallListFor] = useState<string | null>(null);

  const { config } = state;
  const rules = config.dateRules;
  const list = closuresList({
    config,
    sectionNames,
    timezone: scope.timezone,
    today: scope.today,
    nowMinute: minutesOfDayIn(now, scope.timezone),
    summaries: summaries.error ? null : (summaries.data ?? null),
  });
  const ctx = { t, format };
  const ruleOf = (id: string): SpecialDateRule | undefined =>
    rules.find((r): r is SpecialDateRule => r.id === id && r.kind === "closure");
  const itemOf = (row: Row) => {
    const rule = ruleOf(row.ruleId);
    const earlier = row.group === "earlier";
    const open = !earlier && rule !== undefined;
    return (
      <ClosureListItem
        key={row.ruleId}
        title={earlier ? earlierRowTitle(row, ctx) : closureRowTitle(row, scope.today, ctx)}
        subject={closureRowDate(row, ctx)}
        summary={row.outcomes}
        isManager={scope.isManager}
        pause={!earlier && row.pause}
        retrying={actions.retryingId === row.ruleId}
        onEdit={
          !earlier && !row.pause && row.editable && rule
            ? () => actions.open("edit", rule)
            : undefined
        }
        onEditDates={
          !earlier && row.series && rule ? () => actions.open("series", rule) : undefined
        }
        skips={
          !earlier && row.series
            ? row.series.skipped.map((skip) => ({
                id: skip.skipId,
                label: format.formatCalendarDate(skip.date, DATE_FORMAT),
              }))
            : undefined
        }
        onRestore={(skipId) => void actions.restoreSkip(skipId)}
        onReopen={open && rule ? () => actions.open("reopen", rule) : undefined}
        onCallList={() => setCallListFor(row.ruleId)}
        onRetry={() => void actions.retryRefunds(row.ruleId)}
      />
    );
  };

  const groups = [
    { id: "now", rows: list.now },
    { id: "upcoming", rows: list.upcoming },
    { id: "earlier", rows: list.earlier },
  ] as const;
  const empty = groups.every((group) => group.rows.length === 0);

  return (
    <div className={styles.panel}>
      {rowSave.failure.length > 0 && (
        <Alert variant="error" title={t("alertTitle.saveFailed")}>
          {rowSave.failure.map((message) => (
            <div key={message}>{message}</div>
          ))}
        </Alert>
      )}
      {/* Outside the alert, which would read every row aloud. */}
      {rowSave.failure.length > 0 && <StrandedBookings reservations={rowSave.stranded} />}
      {summaries.error && (
        <ErrorRetryBanner
          title={t("availabilitySpecial.summariesLoadError")}
          error={describeApiError(summaries.error).detail}
          details={describeApiError(summaries.error).raw}
          onRetry={() => void summaries.refetch()}
        />
      )}
      {summaries.isLoading && (
        <SkeletonGroup>
          <Skeleton variant="text" lines={3} />
        </SkeletonGroup>
      )}
      {empty && !summaries.isLoading ? (
        <Text variant="body" color="secondary">
          {t("availabilityHub.closuresPage.empty")}
        </Text>
      ) : (
        groups
          .filter((group) => group.rows.length > 0)
          .map((group) => (
            <section key={group.id} className={styles.group}>
              <Text as="h2" variant="label">
                {t(`availabilityHub.closuresPage.group.${group.id}`)}
              </Text>
              <ul className={styles.list}>{group.rows.map(itemOf)}</ul>
            </section>
          ))
      )}
      {callListFor && (
        <CallListDialog
          venueId={venueId}
          ruleId={callListFor}
          onClose={() => setCallListFor(null)}
        />
      )}
      {actions.dialogs}
    </div>
  );
}
