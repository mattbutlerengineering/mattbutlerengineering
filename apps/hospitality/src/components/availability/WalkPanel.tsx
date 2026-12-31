import { useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import {
  Badge,
  Button,
  Heading,
  SegmentedControl,
  Skeleton,
  SkeletonGroup,
  Stack,
  Steps,
  Text,
} from "@mattbutlerengineering/rialto";
import type { WalkResult, WalkStep } from "@mbe/types";
import type { WalkChannel } from "./availability-address.js";
import { minuteText } from "./closure-band.js";
import { isManagerOnly } from "./explain-day.js";
import {
  factLines,
  openingStepIndex,
  steppedIndex,
  walkDestination,
  walkDestinationPath,
  walkSummaryText,
} from "./walk-gates.js";
import { PassageCanvas } from "./passage/PassageCanvas.js";
import { passageStepFor } from "./passage/passage-step.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useWalkRequest } from "../../hooks/useWalkRequest.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./WalkPanel.module.css";

const BADGE_VARIANT: Record<WalkStep["status"], "success" | "warning" | "neutral"> = {
  pass: "success",
  stop: "warning",
  soft: "warning",
  skipped: "neutral",
  not_reached: "neutral",
};

interface Service {
  readonly serviceId: string;
  readonly serviceName: string;
}

interface WalkRequest {
  readonly venueId: string;
  readonly date: string;
  readonly time: string;
  readonly partySize: number;
  readonly channel: WalkChannel;
}

/**
 * One booking request, replayed through the eight gates of the availability pipeline (ADR-043),
 * inside Explain this day. It opens on the gate that decided the outcome; every fact is text, so
 * it works without WebGL and the scene only decorates it.
 */
export function WalkPanel(props: {
  readonly request: WalkRequest;
  /** The service whose time was pressed; none when the day does not offer the time. */
  readonly serviceId?: string | undefined;
  readonly services?: readonly Service[];
  readonly isManager: boolean;
  readonly onChannelChange: (channel: WalkChannel) => void;
}) {
  const { t } = useTranslation();
  const { request, serviceId, services = [], isManager, onChannelChange } = props;
  return (
    <Stack gap="md">
      <SegmentedControl
        aria-label={t("availabilityWalk.channelLabel")}
        segments={[
          { id: "online", label: t("availabilityWalk.channel.online") },
          { id: "phone", label: t("availabilityWalk.channel.phone") },
        ]}
        value={request.channel}
        onChange={(next) => onChannelChange(next === "phone" ? "phone" : "online")}
      />
      <WalkBody request={request} serviceId={serviceId} services={services} isManager={isManager} />
    </Stack>
  );
}

function WalkBody(props: {
  readonly request: WalkRequest;
  readonly serviceId: string | undefined;
  readonly services: readonly Service[];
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
  const { request, venueServiceId } = walk.data;
  // A request names no service: where two cover its time, the engine gives it to one of them.
  const walked =
    props.serviceId !== undefined && venueServiceId !== props.serviceId
      ? props.services.find((service) => service.serviceId === venueServiceId)
      : undefined;
  return (
    <WalkResultView
      key={`${request.date}|${request.time}|${request.partySize}|${request.channel}`}
      result={walk.data}
      otherService={walked?.serviceName}
      isManager={props.isManager}
      stale={walk.isPlaceholderData === true}
    />
  );
}

function WalkResultView(props: {
  readonly result: WalkResult;
  readonly otherService: string | undefined;
  readonly isManager: boolean;
  readonly stale: boolean;
}) {
  const { result, otherService, isManager, stale } = props;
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
      <Text variant="body" color="primary" role="status">
        {walkSummaryText(result, minuteText(result.minute, t, format), t)}
      </Text>
      {otherService && (
        <Text variant="body" color="primary">
          {t("availabilityWalk.otherService", {
            service: otherService,
            time: minuteText(result.minute, t, format),
          })}
        </Text>
      )}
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
      <Heading level={4} size={6} id="walk-panel-heading">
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
