import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import {
  Badge,
  Button,
  DatePicker,
  Heading,
  SegmentedControl,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  TimePicker,
} from "@mattbutlerengineering/rialto";
import { resolveDayV2 } from "@mbe/availability";
import type { AvailabilityConfigV2, DayTraceResult, TracedTime } from "@mbe/types";
import {
  availabilityPath,
  EXPLAIN_PARTY_MAX,
  pickWalkTime,
  readExplainAddress,
  walkClock,
  type WalkChannel,
} from "../components/availability/availability-address.js";
import { WalkBody } from "./AvailabilityWalkPage.js";
import { minuteText } from "../components/availability/closure-band.js";
import { DayBody } from "../components/availability/AvailabilityDayDrawer.js";
import {
  destinationOf,
  destinationPath,
  groupByService,
  isManagerOnly,
  reasonText,
  summaryText,
} from "../components/availability/explain-day.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { useVenueFloorPlanSections } from "../hooks/useFloorPlans.js";
import { useAvailabilityScope, type AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { useDayTrace } from "../hooks/useDayTrace.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { describeApiError } from "../lib/describe-api-error.js";
import styles from "./AvailabilityExplainPage.module.css";

const PARTY_OPTIONS = Array.from({ length: EXPLAIN_PARTY_MAX }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1),
}));

const formatMinuteAsWalkTime = (minute: number): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
};

/**
 * `availability/explain` (#10047, #15351): pick a date and a party size, read the rules that set
 * the day's hours and the outcome of every time the engine considers, and expand any row to walk
 * that request through the eight gates. Date, party size, and optional walk time/channel live in
 * the address.
 */
export function AvailabilityExplainPage() {
  const { t } = useTranslation();
  const scope = useAvailabilityScope();
  const navigate = useNavigate();
  const address = readExplainAddress(useLocation());
  const date = address.date ?? scope.today;
  const { partySize, time: walkTime, channel: walkChannel } = address;
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  const go = (next: {
    date?: string;
    partySize?: number;
    time?: string | null;
    channel?: WalkChannel;
  }) => {
    const resolvedTime = next.time === undefined ? walkTime : next.time;
    const resolvedChannel = next.channel ?? walkChannel;
    void navigate(
      availabilityPath({
        view: "explain",
        date: next.date ?? date,
        partySize: next.partySize ?? partySize,
        ...(resolvedTime ? { time: resolvedTime, channel: resolvedChannel } : {}),
      }),
      { replace: true }
    );
  };

  return (
    <>
      <PageHeader
        title={t("availabilityExplain.title")}
        description={t("availabilityExplain.description")}
      />
      <PageBody>
        {scope.venueId ? (
          <>
            <div className={styles.controls}>
              <DatePicker
                label={t("availabilityExplain.dateLabel")}
                value={date}
                onChange={(next) => next && go({ date: next })}
              />
              <Select
                label={t("availabilityExplain.partySizeLabel")}
                options={PARTY_OPTIONS}
                value={String(partySize)}
                onChange={(next) => go({ partySize: Number(next) })}
              />
            </div>
            <TraceBody
              venueId={scope.venueId}
              date={date}
              partySize={partySize}
              walkTime={walkTime}
              walkChannel={walkChannel}
              onWalkChange={(next) => go(next)}
              scope={scope}
            />
          </>
        ) : (
          <Text variant="body" color="secondary">
            {t("availability.noVenue")}
          </Text>
        )}
      </PageBody>
    </>
  );
}

AvailabilityExplainPage.displayName = "AvailabilityExplainPage";

function TraceBody(props: {
  readonly venueId: string;
  readonly date: string;
  readonly partySize: number;
  readonly walkTime: string | null;
  readonly walkChannel: WalkChannel;
  readonly onWalkChange: (next: { time?: string | null; channel?: WalkChannel }) => void;
  readonly scope: AvailabilityScope;
}) {
  const { venueId, date, partySize, walkTime, walkChannel, onWalkChange, scope } = props;
  const { t } = useTranslation();
  const trace = useDayTrace({ venueId, date, partySize });
  if (trace.error && !trace.data) {
    const failure = describeApiError(trace.error);
    return (
      <ErrorRetryBanner
        title={t("availabilityExplain.loadError")}
        error={failure.detail}
        details={failure.raw}
        onRetry={() => void trace.refetch()}
      />
    );
  }
  if (!trace.data) {
    return (
      <div role="status" aria-label={t("availabilityExplain.loading")}>
        <SkeletonGroup>
          <Skeleton variant="text" lines={6} />
        </SkeletonGroup>
      </div>
    );
  }
  return (
    <TraceResult
      venueId={venueId}
      result={trace.data}
      past={date < scope.today}
      isManager={scope.isManager}
      stale={trace.isPlaceholderData === true}
      config={scope.state?.config ?? null}
      timezone={scope.timezone}
      configFailure={
        scope.load === "error"
          ? { detail: scope.loadError ?? t("availabilityHub.hub.loadErrorDetail") }
          : null
      }
      onRetryConfig={scope.refresh}
      walkTime={walkTime}
      walkChannel={walkChannel}
      onWalkChange={onWalkChange}
    />
  );
}

function TraceResult(props: {
  readonly venueId: string;
  readonly result: DayTraceResult;
  readonly past: boolean;
  readonly isManager: boolean;
  readonly stale: boolean;
  /** The config and zone the day's layers resolve against, as the day drawer resolves them. */
  readonly config: AvailabilityConfigV2 | null;
  readonly timezone: string;
  /** Set when the config read failed: the rules cannot be resolved, so the banner stands in. */
  readonly configFailure: { readonly detail: string } | null;
  readonly onRetryConfig: () => void;
  readonly walkTime: string | null;
  readonly walkChannel: WalkChannel;
  readonly onWalkChange: (next: { time?: string | null; channel?: WalkChannel }) => void;
}) {
  const { venueId, result, past, isManager, stale, config, timezone } = props;
  const { configFailure, onRetryConfig, walkTime, walkChannel, onWalkChange } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const day = useMemo(
    () => (config ? resolveDayV2({ timezone, config }, result.serviceDate) : null),
    [config, timezone, result.serviceDate]
  );
  const sections = useVenueFloorPlanSections({ venueId });
  const sectionNames = useMemo(
    () => new Map((sections.data ?? []).map((s) => [s.id, s.name])),
    [sections.data]
  );
  const groups = groupByService(result.times);
  const matchedWalkRow =
    walkTime !== null &&
    result.times.some((row) => formatMinuteAsWalkTime(row.minute) === walkTime);

  return (
    <Stack gap="md" aria-busy={stale}>
      {past && (
        <Text variant="caption" color="secondary">
          {t("availabilityExplain.pastDate")}
        </Text>
      )}
      <section aria-labelledby="explain-rules">
        <Heading level={2} size={5} id="explain-rules">
          {t("availabilityExplain.rulesHeading")}
        </Heading>
        {configFailure ? (
          <ErrorRetryBanner
            title={t("availability.loadError")}
            error={configFailure.detail}
            onRetry={onRetryConfig}
          />
        ) : day ? (
          <DayBody
            day={day}
            date={result.serviceDate}
            dateExceptions={config?.dateExceptions}
            availabilityBlocks={config?.availabilityBlocks}
            sectionNames={sectionNames}
            alwaysShowStack
          />
        ) : (
          <SkeletonGroup>
            <Skeleton variant="text" lines={3} />
          </SkeletonGroup>
        )}
      </section>

      {walkTime !== null && !matchedWalkRow && (
        <section aria-labelledby="explain-walk-standalone" className={styles.walkPanel}>
          <div className={styles.walkToolbar}>
            <Heading level={2} size={5} id="explain-walk-standalone">
              {t("availabilityWalk.title")}
            </Heading>
            <Button variant="secondary" size="sm" onClick={() => onWalkChange({ time: null })}>
              {t("availabilitySpecial.callList.close")}
            </Button>
          </div>
          <div className={styles.controls}>
            {(() => {
              const { clock, nextDay } = walkClock(walkTime);
              const clockText = format.formatLocalTime(clock);
              return (
                <TimePicker
                  label={t("availabilityWalk.timeLabel")}
                  value={clock}
                  hint={
                    nextDay ? t("availability.calendar.nextDay", { time: clockText }) : undefined
                  }
                  onChange={(next) => next && onWalkChange({ time: pickWalkTime(next, walkTime) })}
                />
              );
            })()}
            <SegmentedControl
              aria-label={t("availabilityWalk.channelLabel")}
              segments={[
                { id: "online", label: t("availabilityWalk.channel.online") },
                { id: "phone", label: t("availabilityWalk.channel.phone") },
              ]}
              value={walkChannel}
              onChange={(next) => onWalkChange({ channel: next === "phone" ? "phone" : "online" })}
            />
          </div>
          <WalkBody
            request={{
              venueId,
              date: result.serviceDate,
              time: walkTime,
              partySize: result.partySize,
              channel: walkChannel,
            }}
            past={false}
            isManager={isManager}
          />
        </section>
      )}

      <section aria-labelledby="explain-times">
        <Heading level={2} size={5} id="explain-times">
          {t("availabilityExplain.timesHeading")}
        </Heading>
        {result.times.length === 0 ? (
          <Text variant="body" color="secondary">
            {t("availabilityExplain.closedAllDay")}
          </Text>
        ) : (
          <Stack gap="md">
            <Text variant="body" color="primary" role="status">
              {summaryText(result.times, result.partySize, t)}
            </Text>
            {groups.map((group) => (
              <div key={group.serviceId}>
                <Heading level={3} size={6}>
                  {group.serviceName}
                </Heading>
                <ul className={styles.times}>
                  {group.times.map((time) => {
                    const rowWalkTime = formatMinuteAsWalkTime(time.minute);
                    return (
                      <TimeRow
                        key={`${time.serviceId}-${time.minute}`}
                        venueId={venueId}
                        time={time}
                        rowWalkTime={rowWalkTime}
                        date={result.serviceDate}
                        isManager={isManager}
                        partySize={result.partySize}
                        channel={walkChannel}
                        expanded={walkTime === rowWalkTime}
                        onToggleWalk={() =>
                          onWalkChange({
                            time: walkTime === rowWalkTime ? null : rowWalkTime,
                            channel: walkTime === rowWalkTime ? undefined : result.channel,
                          })
                        }
                        onChannelChange={(next) =>
                          onWalkChange({ time: rowWalkTime, channel: next })
                        }
                      />
                    );
                  })}
                </ul>
              </div>
            ))}
          </Stack>
        )}
      </section>
    </Stack>
  );
}

function TimeRow(props: {
  readonly venueId: string;
  readonly time: TracedTime;
  readonly rowWalkTime: string;
  readonly date: string;
  readonly isManager: boolean;
  readonly partySize: number;
  readonly channel: WalkChannel;
  readonly expanded: boolean;
  readonly onToggleWalk: () => void;
  readonly onChannelChange: (channel: WalkChannel) => void;
}) {
  const {
    venueId,
    time,
    rowWalkTime,
    date,
    isManager,
    partySize,
    channel,
    expanded,
    onToggleWalk,
    onChannelChange,
  } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const label = minuteText(time.minute, t, format);
  const reason = time.reason;
  const destination = reason ? destinationOf(reason) : null;
  const linked = destination !== null && (isManager || !isManagerOnly(destination));
  const linkText = destination ? t(`availabilityExplain.link.${destination}`) : "";
  const panelId = `explain-walk-${time.serviceId}-${time.minute}`;
  return (
    <li className={styles.timeItem} data-outcome={time.outcome} data-testid="explain-time">
      <div className={styles.time}>
        <Text as="span" variant="label" color="primary">
          {label}
        </Text>
        <Badge variant={time.outcome === "bookable" ? "success" : "warning"}>
          {t(`availabilityExplain.outcome.${time.outcome}`)}
        </Badge>
        {reason && (
          <Text as="span" variant="body" color="secondary" className={styles.reason}>
            {reasonText(reason, time, t, format)}
          </Text>
        )}
        {linked && destination && (
          <Link
            to={destinationPath(destination, time, date)}
            className={styles.link}
            aria-label={t("availabilityExplain.link.label", { link: linkText, time: label })}
          >
            {linkText}
          </Link>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={t("availabilityExplain.walkLabel", { time: label })}
          onClick={onToggleWalk}
        >
          {t("availabilityExplain.walk")}
        </Button>
      </div>
      {expanded && (
        <div id={panelId} className={styles.walkPanel} data-testid="explain-walk-panel">
          <div className={styles.walkToolbar}>
            <SegmentedControl
              aria-label={t("availabilityWalk.channelLabel")}
              segments={[
                { id: "online", label: t("availabilityWalk.channel.online") },
                { id: "phone", label: t("availabilityWalk.channel.phone") },
              ]}
              value={channel}
              onChange={(next) => onChannelChange(next === "phone" ? "phone" : "online")}
            />
          </div>
          <WalkBody
            request={{ venueId, date, time: rowWalkTime, partySize, channel }}
            past={false}
            isManager={isManager}
          />
        </div>
      )}
    </li>
  );
}
