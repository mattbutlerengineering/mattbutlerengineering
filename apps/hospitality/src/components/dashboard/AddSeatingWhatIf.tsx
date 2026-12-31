import { useMemo, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button, Card, Select, Skeleton, SkeletonGroup, Text } from "@mattbutlerengineering/rialto";
import {
  busiestTurnedAwaySlot,
  type CandidateSeating,
  type LostDemand,
  type LostDemandWhatIf,
} from "@mbe/types";
import { blocksPage } from "../../lib/blocks-page.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { useLostDemandWhatIf } from "../../hooks/useLostDemandWhatIf.js";
import { useIsManager } from "../../hooks/useIsManager.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { availabilityPath } from "../availability/availability-address.js";
import { formatCalendarDate, formatLocalTime } from "../../utils/format.js";
import { venueDate } from "../../utils/service-day.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner";
import { nextDateForWeekday, type ApplySeatingDraft } from "./seating-draft-date.js";
import styles from "./AddSeatingWhatIf.module.css";

interface AddSeatingWhatIfProps {
  readonly venueId: string | null;
  /** The venue's turned-away counts; the control needs timed demand to pick a starting slot. */
  readonly demand: LostDemand | null | undefined;
  /** Optional handler invoked when the operator clicks "Apply this seating". Defaults to opening the special hours form filled in with it. */
  readonly onApplySeating?: (draft: ApplySeatingDraft) => void;
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const STEP_MINUTES = 30;
const TIMES = Array.from({ length: (24 * 60) / STEP_MINUTES }, (_, i) => i * STEP_MINUTES);

const hhmm = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** 2026-11-01 is a Sunday, so weekday N (0 = Sunday) is the (1 + N)th of that week. */
const weekdayName = (locale: string, weekday: number): string =>
  formatCalendarDate(`2026-11-0${weekday + 1}`, { weekday: "long" }, locale);

const clock = (locale: string, minute: number): string => formatLocalTime(hhmm(minute), locale);

function RouterApplyButton({
  draft,
  label,
}: {
  readonly draft: ApplySeatingDraft;
  readonly label: string;
}) {
  const navigate = useNavigate();
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() =>
        void navigate(
          availabilityPath({ view: "exceptions", seating: { date: draft.date, time: draft.time } })
        )
      }
    >
      {label}
    </Button>
  );
}

interface ResultProps {
  readonly result: LostDemandWhatIf;
  readonly locale: string;
  readonly t: TFunction;
}

/** One plain sentence per outcome; only an estimate carries a number. */
function Result({ result, locale, t }: ResultProps) {
  const shared = {
    weekday: weekdayName(locale, result.weekday),
    time: clock(locale, result.minute),
  };
  if (result.outcome === "closed") return <Text>{t("home.whatIf.closed", shared)}</Text>;
  if (result.outcome === "already_offered") {
    return <Text>{t("home.whatIf.alreadyOffered", shared)}</Text>;
  }
  if (result.outcome === "blocked") return <Text>{t("home.whatIf.blocked", shared)}</Text>;
  return (
    <>
      <Text variant="body">
        {result.searches === 0
          ? t("home.whatIf.none", shared)
          : t("home.whatIf.estimate", {
              ...shared,
              count: result.searches,
              perNight: result.perNight,
            })}
      </Text>
      {result.anyTimeSearches > 0 && (
        <Text className={styles.note} color="secondary">
          {t("home.whatIf.anyTime", { ...shared, count: result.anyTimeSearches })}
        </Text>
      )}
    </>
  );
}

/** "Add a seating at…": the server previews the seating and says what it would have caught. */
export function AddSeatingWhatIf({ venueId, demand, onApplySeating }: AddSeatingWhatIfProps) {
  const busiest = useMemo(() => (demand ? busiestTurnedAwaySlot(demand) : null), [demand]);
  // No timed demand, nothing to start from, and no request is made.
  if (!venueId || !busiest) return null;
  return (
    <AddSeatingCard
      key={venueId}
      venueId={venueId}
      busiest={busiest}
      onApplySeating={onApplySeating}
    />
  );
}

function AddSeatingCard({
  venueId,
  busiest,
  onApplySeating,
}: {
  readonly venueId: string;
  readonly busiest: CandidateSeating;
  readonly onApplySeating?: (draft: ApplySeatingDraft) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const format = useVenueFormat();
  const inRouter = useInRouterContext();
  // Only a Manager can save hours; a Host reads the estimate.
  const isManager = useIsManager();
  const [picked, setPicked] = useState<CandidateSeating | null>(null);
  const seating = picked ?? busiest;
  const slot = Math.floor(seating.minute / STEP_MINUTES) * STEP_MINUTES;
  const time = hhmm(slot);

  const { data, isLoading, error, refetch } = useLostDemandWhatIf({
    venueId,
    weekday: seating.weekday,
    time,
  });
  const failure = blocksPage(error, data) ? describeApiError(error) : null;

  const [today] = useState(() => venueDate(new Date(), format.timeZone));
  const draft = useMemo<ApplySeatingDraft>(
    () => ({
      weekday: seating.weekday,
      minute: slot,
      time,
      date: nextDateForWeekday(seating.weekday, today),
    }),
    [seating.weekday, slot, time, today]
  );

  const canApply =
    isManager && data?.outcome === "estimated" && (Boolean(onApplySeating) || inRouter);

  return (
    <Card title={t("home.whatIf.title")}>
      <div className={styles.controls}>
        <Select
          aria-label={t("home.whatIf.day")}
          value={String(seating.weekday)}
          options={WEEKDAYS.map((d) => ({ value: String(d), label: weekdayName(locale, d) }))}
          onChange={(v) => setPicked({ ...seating, weekday: Number(v) })}
        />
        <Select
          aria-label={t("home.whatIf.time")}
          value={String(slot)}
          options={TIMES.map((m) => ({ value: String(m), label: clock(locale, m) }))}
          onChange={(v) => setPicked({ ...seating, minute: Number(v) })}
        />
      </div>
      <div role="status" aria-live="polite">
        {failure ? (
          <ErrorRetryBanner
            title={t("home.whatIf.loadFailed")}
            error={failure.detail}
            details={failure.raw}
            onRetry={refetch}
          />
        ) : isLoading || !data ? (
          <SkeletonGroup>
            <Skeleton variant="rect" height={48} width="100%" />
          </SkeletonGroup>
        ) : (
          <Result result={data} locale={locale} t={t} />
        )}
      </div>
      {canApply ? (
        <div className={styles.actions}>
          {onApplySeating ? (
            <Button variant="secondary" size="sm" onClick={() => onApplySeating(draft)}>
              {t("home.whatIf.apply")}
            </Button>
          ) : (
            <RouterApplyButton draft={draft} label={t("home.whatIf.apply")} />
          )}
        </div>
      ) : null}
      <Text className={styles.note} color="secondary">
        {t("home.whatIf.note")}
      </Text>
    </Card>
  );
}
