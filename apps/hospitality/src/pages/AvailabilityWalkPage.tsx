import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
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
  Steps,
  Text,
  TimePicker,
} from "@mattbutlerengineering/rialto";
import type { WalkResult, WalkStep } from "@mbe/types";
import {
  availabilityPath,
  EXPLAIN_PARTY_MAX,
  pickWalkTime,
  readWalkAddress,
  walkClock,
  type WalkChannel,
} from "../components/availability/availability-address.js";
import { minuteText } from "../components/availability/closure-band.js";
import { isManagerOnly } from "../components/availability/explain-day.js";
import {
  factLines,
  openingStepIndex,
  steppedIndex,
  walkDestination,
  walkDestinationPath,
  walkSummaryText,
} from "../components/availability/walk-gates.js";
import { PassageCanvas } from "../components/availability/passage/PassageCanvas.js";
import { passageStepFor } from "../components/availability/passage/passage-step.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageHeader } from "../components/PageHeader.js";
import { useAvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { useWalkRequest } from "../hooks/useWalkRequest.js";
import { describeApiError } from "../lib/describe-api-error.js";
import styles from "./AvailabilityWalkPage.module.css";

const PARTY_OPTIONS = Array.from({ length: EXPLAIN_PARTY_MAX }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1),
}));

const BADGE_VARIANT: Record<WalkStep["status"], "success" | "warning" | "neutral"> = {
  pass: "success",
  stop: "warning",
  soft: "warning",
  skipped: "neutral",
  not_reached: "neutral",
};

/**
 * `availability/explain/walk` (ADR-043): one booking request, replayed through the eight gates of
 * the availability pipeline. Date, time, party and channel live in the address. The page opens on
 * the gate that decided the outcome; every fact is text, so it works without WebGL and a later
 * scene only decorates it.
 */
export function AvailabilityWalkPage() {
  const { t } = useTranslation();
  const scope = useAvailabilityScope();
  const navigate = useNavigate();
  const address = readWalkAddress(useLocation());
  const date = address.date ?? scope.today;
  const { time, partySize, channel } = address;
  const format = useVenueFormat();
  const { clock, nextDay } = walkClock(time);
  const clockText = format.formatLocalTime(clock);
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  const go = (next: { date?: string; time?: string; partySize?: number; channel?: WalkChannel }) =>
    void navigate(availabilityPath({ view: "walk", date, time, partySize, channel, ...next }), {
      replace: true,
    });

  return (
    <div className={styles.page}>
      <PageHeader
        title={t("availabilityWalk.title")}
        description={t("availabilityWalk.description")}
        aside={
          <Link to={availabilityPath({ view: "explain", date, partySize })} className={styles.link}>
            {t("availabilityWalk.back")}
          </Link>
        }
      />
      {scope.venueId ? (
        <>
          <div className={styles.controls}>
            <DatePicker
              label={t("availabilityExplain.dateLabel")}
              value={date}
              onChange={(next) => next && go({ date: next })}
            />
            <TimePicker
              label={t("availabilityWalk.timeLabel")}
              value={clock}
              hint={nextDay ? t("availability.calendar.nextDay", { time: clockText }) : undefined}
              onChange={(next) => next && go({ time: pickWalkTime(next, time) })}
            />
            <Select
              label={t("availabilityExplain.partySizeLabel")}
              options={PARTY_OPTIONS}
              value={String(partySize)}
              onChange={(next) => go({ partySize: Number(next) })}
            />
            <SegmentedControl
              aria-label={t("availabilityWalk.channelLabel")}
              segments={[
                { id: "online", label: t("availabilityWalk.channel.online") },
                { id: "phone", label: t("availabilityWalk.channel.phone") },
              ]}
              value={channel}
              onChange={(next) => go({ channel: next === "phone" ? "phone" : "online" })}
            />
          </div>
          <WalkBody
            request={{ venueId: scope.venueId, date, time, partySize, channel }}
            past={date < scope.today}
            isManager={scope.isManager}
          />
        </>
      ) : (
        <Text variant="body" color="secondary">
          {t("availability.noVenue")}
        </Text>
      )}
    </div>
  );
}

AvailabilityWalkPage.displayName = "AvailabilityWalkPage";

function WalkBody(props: {
  readonly request: {
    readonly venueId: string;
    readonly date: string;
    readonly time: string;
    readonly partySize: number;
    readonly channel: WalkChannel;
  };
  readonly past: boolean;
  readonly isManager: boolean;
}) {
  const { t } = useTranslation();
  const walk = useWalkRequest(props.request);
  if (walk.error && !walk.data) {
    const failure = describeApiError(walk.error);
    return (
      <ErrorRetryBanner
        title={t("availabilityWalk.loadError")}
        error={failure.detail}
        details={failure.raw}
        onRetry={() => void walk.refetch()}
      />
    );
  }
  if (!walk.data) {
    return (
      <div role="status" aria-label={t("availabilityWalk.loading")}>
        <SkeletonGroup>
          <Skeleton variant="text" lines={6} />
        </SkeletonGroup>
      </div>
    );
  }
  const { request } = walk.data;
  return (
    <WalkResultView
      key={`${request.date}|${request.time}|${request.partySize}|${request.channel}`}
      result={walk.data}
      past={props.past}
      isManager={props.isManager}
      stale={walk.isPlaceholderData === true}
    />
  );
}

function WalkResultView(props: {
  readonly result: WalkResult;
  readonly past: boolean;
  readonly isManager: boolean;
  readonly stale: boolean;
}) {
  const { result, past, isManager, stale } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const [selected, setSelected] = useState(() => openingStepIndex(result));
  const count = result.steps.length;
  const step = result.steps[selected];
  // A fresh object each render would re-fire PassageCanvas's step effect for the same gate.
  const passageStep = useMemo(() => passageStepFor(result, selected), [result, selected]);

  const onKeyDown = (event: KeyboardEvent) => {
    const next = steppedIndex(event.key, selected, count);
    if (next === null) return;
    event.preventDefault();
    setSelected(next);
  };

  return (
    <Stack gap="md" aria-busy={stale}>
      {past && (
        <Text variant="caption" color="secondary">
          {t("availabilityWalk.pastDate")}
        </Text>
      )}
      <Text variant="body" color="primary" role="status">
        {walkSummaryText(result, minuteText(result.minute, t, format), t)}
      </Text>
      <PassageCanvas step={passageStep} className={styles.passage} />
      <div className={styles.layout}>
        <Stack gap="sm" className={styles.gates} onKeyDown={onKeyDown}>
          <Steps
            orientation="vertical"
            currentStep={selected}
            onStepClick={setSelected}
            steps={result.steps.map((s) => ({
              label: t(`availabilityWalk.gate.${s.gate}.name`),
              description: t(`availabilityWalk.status.${s.status}`),
              completed: s.status === "pass" || s.status === "soft",
            }))}
          />
          <Text variant="caption" color="secondary">
            {t("availabilityWalk.hint")}
          </Text>
        </Stack>
        {step && (
          <GatePanel
            result={result}
            step={step}
            count={count}
            isManager={isManager}
            onMove={(by) => setSelected(Math.min(Math.max(selected + by, 0), count - 1))}
          />
        )}
      </div>
    </Stack>
  );
}

function GatePanel(props: {
  readonly result: WalkResult;
  readonly step: WalkStep;
  readonly count: number;
  readonly isManager: boolean;
  readonly onMove: (by: -1 | 1) => void;
}) {
  const { result, step, count, isManager, onMove } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const name = t(`availabilityWalk.gate.${step.gate}.name`);
  const destination = walkDestination(step);
  const linked = destination !== null && (isManager || !isManagerOnly(destination));
  const lines = factLines(step, t, format);
  return (
    <section className={styles.panel} aria-labelledby="walk-panel-heading" aria-live="polite">
      <Heading level={2} size={4} id="walk-panel-heading">
        {t("availabilityWalk.panelHeading", { index: step.index, total: count, name })}
      </Heading>
      <Badge variant={BADGE_VARIANT[step.status]}>
        {t(`availabilityWalk.status.${step.status}`)}
      </Badge>
      <Text variant="body" color="secondary">
        {t(`availabilityWalk.gate.${step.gate}.checked`)}
      </Text>
      {step.skipped && (
        <Text variant="body" color="primary">
          {t(`availabilityWalk.skipped.${step.skipped}`, { defaultValue: step.skipped })}
        </Text>
      )}
      {step.code && (
        <Text variant="body" color="primary">
          {t(`availabilityWalk.code.${step.code}`)}
          {" ("}
          {t("availabilityWalk.reasonCode")}
          {": "}
          <code>{step.code}</code>
          {")"}
        </Text>
      )}
      {lines.length > 0 && (
        <dl className={styles.facts}>
          {lines.map((line) => (
            <div key={line.key} className={styles.fact}>
              <Text as="dt" variant="caption" color="secondary">
                {line.label}
              </Text>
              <Text as="dd" variant="body" color="primary" className={styles.value}>
                {line.value}
              </Text>
            </div>
          ))}
        </dl>
      )}
      {linked && destination ? (
        <Link to={walkDestinationPath(destination, result, step)} className={styles.link}>
          {t(`availabilityWalk.edit.${destination}`)}
        </Link>
      ) : (
        destination !== null && (
          <Text variant="caption" color="secondary">
            {t("availabilityWalk.managerOnly")}
          </Text>
        )
      )}
      {destination === null && (
        <Text variant="caption" color="secondary">
          {t("availabilityWalk.noSetting")}
        </Text>
      )}
      <div className={styles.moves}>
        <Button variant="secondary" disabled={step.index <= 1} onClick={() => onMove(-1)}>
          {t("availabilityWalk.previous")}
        </Button>
        <Button variant="secondary" disabled={step.index >= count} onClick={() => onMove(1)}>
          {t("availabilityWalk.next")}
        </Button>
      </div>
    </section>
  );
}
