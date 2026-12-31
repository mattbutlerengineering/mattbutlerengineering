import {
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import {
  Badge,
  Button,
  DatePicker,
  Heading,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import { resolveDayV2 } from "@mbe/availability";
import type { AvailabilityConfigV2, DayTraceResult, TracedTime } from "@mbe/types";
import {
  availabilityPath,
  EXPLAIN_PARTY_MAX,
  readExplainAddress,
  walkMinuteOf,
  walkTimeOf,
  type WalkChannel,
} from "../components/availability/availability-address.js";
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
import { lazyPage } from "../utils/lazy-page.js";
import styles from "./AvailabilityExplainPage.module.css";

const PARTY_OPTIONS = Array.from({ length: EXPLAIN_PARTY_MAX }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1),
}));

/**
 * `availability/explain` (#10047): pick a date and a party size, read the rules that set the
 * day's hours and the outcome of every time the engine considers, each removed time with the rule
 * that removed it and the screen that edits that rule. Any row opens the walk of that request
 * through the eight gates, in place (ADR-043). Date, party size and the open walk live in the
 * address.
 */
export function AvailabilityExplainPage() {
  const { t } = useTranslation();
  const scope = useAvailabilityScope();
  const navigate = useNavigate();
  const address = readExplainAddress(useLocation());
  const date = address.date ?? scope.today;
  const { partySize, time, channel } = address;
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  const go = (next: {
    date?: string;
    partySize?: number;
    time?: string | undefined;
    channel?: WalkChannel;
  }) =>
    void navigate(
      availabilityPath({
        view: "explain",
        date,
        partySize,
        ...(time !== null && { time }),
        channel,
        ...next,
      }),
      { replace: true }
    );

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
              scope={scope}
              walk={{ time, channel, change: go }}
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

const WalkPanel = lazyPage(() => import("../components/availability/WalkPanel.js"), "WalkPanel");

/** The one request being walked, as the address names it, and how to name another. */
interface Walk {
  /** `null` when none is open. */
  readonly time: string | null;
  readonly channel: WalkChannel;
  readonly change: (next: { time?: string | undefined; channel?: WalkChannel }) => void;
}

const rowKey = (time: TracedTime): string => `${time.serviceId}-${time.minute}`;

function TraceBody(props: {
  readonly venueId: string;
  readonly date: string;
  readonly partySize: number;
  readonly scope: AvailabilityScope;
  readonly walk: Walk;
}) {
  const { venueId, date, partySize, scope, walk } = props;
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
      walk={walk}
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
  readonly walk: Walk;
}) {
  const { venueId, result, past, isManager, stale, config, timezone } = props;
  const { configFailure, onRetryConfig, walk } = props;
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
  // Two services can offer the same minute, and one request is walked once: under the row pressed.
  const [pressed, setPressed] = useState<string | null>(null);
  const walked = result.times.filter((row) => walkTimeOf(row.minute) === walk.time).map(rowKey);
  const openRow = walked.find((key) => key === pressed) ?? walked[0];
  const openServiceId = result.times.find((row) => rowKey(row) === openRow)?.serviceId;
  const { focusAfter } = useFocusAfter();
  // A shared link opens far down a long list: bring its walk into view, once. Braces, because
  // newer browsers return a promise here, which React would take for a cleanup.
  const sharedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void sharedRef.current?.scrollIntoView?.({ block: "start" });
  }, []);
  const panel = walk.time !== null && (
    <Suspense
      fallback={
        <SkeletonGroup>
          <Skeleton variant="text" lines={6} />
        </SkeletonGroup>
      }
    >
      <WalkPanel
        request={{
          venueId,
          date: result.serviceDate,
          time: walk.time,
          partySize: result.partySize,
          channel: walk.channel,
        }}
        serviceId={openServiceId}
        services={groups}
        isManager={isManager}
        onChannelChange={(channel) => walk.change({ channel })}
      />
    </Suspense>
  );
  const toggle = (row: TracedTime) => {
    const key = rowKey(row);
    setPressed(key);
    walk.change({ time: key === openRow ? undefined : walkTimeOf(row.minute) });
  };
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
      <section aria-labelledby="explain-times">
        <Heading level={2} size={5} id="explain-times">
          {t("availabilityExplain.timesHeading")}
        </Heading>
        {panel && openRow === undefined && (
          // A shared link can name a time this day does not offer; its gates still say why.
          <section aria-labelledby="explain-walk">
            <div ref={sharedRef} className={styles.time}>
              <Heading level={3} size={6} id="explain-walk">
                {t("availabilityExplain.walkLabel", {
                  time: minuteText(walkMinuteOf(walk.time), t, format),
                })}
              </Heading>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  walk.change({ time: undefined });
                  focusAfter({ kind: "pageHeading" });
                }}
              >
                {t("availabilityExplain.closeWalk")}
              </Button>
            </div>
            {panel}
          </section>
        )}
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
                  {group.times.map((time) => (
                    <TimeRow
                      rowRef={rowKey(time) === openRow ? sharedRef : undefined}
                      key={rowKey(time)}
                      time={time}
                      date={result.serviceDate}
                      isManager={isManager}
                      onWalk={() => toggle(time)}
                      panel={rowKey(time) === openRow ? panel : null}
                    />
                  ))}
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
  readonly rowRef: Ref<HTMLDivElement> | undefined;
  readonly time: TracedTime;
  readonly date: string;
  readonly isManager: boolean;
  readonly onWalk: () => void;
  /** The walk of this time, when it is the one open. */
  readonly panel: ReactNode;
}) {
  const { rowRef, time, date, isManager, onWalk, panel } = props;
  const panelId = useId();
  const { t } = useTranslation();
  const format = useVenueFormat();
  const label = minuteText(time.minute, t, format);
  const reason = time.reason;
  const destination = reason ? destinationOf(reason) : null;
  const linked = destination !== null && (isManager || !isManagerOnly(destination));
  const linkText = destination ? t(`availabilityExplain.link.${destination}`) : "";
  return (
    <li data-outcome={time.outcome} data-testid="explain-time">
      <div ref={rowRef} className={styles.time}>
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
          variant="secondary"
          size="sm"
          aria-expanded={Boolean(panel)}
          aria-controls={panel ? panelId : undefined}
          aria-label={t("availabilityExplain.walkLabel", { time: label })}
          onClick={onWalk}
        >
          {t("availabilityExplain.walk")}
        </Button>
      </div>
      {panel && (
        <div id={panelId} className={styles.walk}>
          {panel}
        </div>
      )}
    </li>
  );
}
