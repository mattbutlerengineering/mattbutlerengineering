import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import {
  Button,
  Card,
  ConfirmDialog,
  Skeleton,
  SkeletonGroup,
  Text,
} from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState, Schedule } from "@mbe/types";
import {
  availabilityPath,
  readAvailabilityAddress,
} from "../components/availability/availability-address.js";
import { compareServiceOptions } from "../components/availability/compare-changes.js";
import { scheduleNameText } from "../components/availability/day-summary.js";
import {
  buildDeleteScheduleChanges,
  isScheduleUnused,
  scheduleUsesFrom,
} from "../components/availability/schedule-changes.js";
import { SaveFailure } from "../components/availability/ScheduleFormParts.js";
import { visibleSchedules } from "../components/availability/superseded-schedules.js";
import { useScheduleSave } from "../components/availability/use-schedule-save.js";
import { useUsageText } from "../components/availability/use-usage-text.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageHeader } from "../components/PageHeader.js";
import { useAvailabilityScope, type AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import styles from "./AvailabilitySeasonalListPage.module.css";

type Target = Parameters<typeof availabilityPath>[0];

/**
 * `availability/seasonal` (availability-hub ux.md, "Seasonal hours"): each set of seasonal hours
 * with where it applies, Edit, Duplicate and Delete, and the reason a row cannot be deleted as
 * text. The editor and compare screens are built later; their addresses come from the address
 * module, which sends them to today's page until then.
 */
export function AvailabilitySeasonalListPage() {
  const { t } = useTranslation();
  const scope = useAvailabilityScope();
  const { from } = readAvailabilityAddress(useLocation());
  const address = (target: Target) => availabilityPath({ ...target, ...(from && { from }) });
  const navigate = useNavigate();
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  return (
    <div className={styles.page}>
      <PageHeader
        title={t("availabilityHub.routes.seasonalHours")}
        aside={
          scope.isManager && (
            <Button onClick={() => navigate(address({ view: "seasonal", screen: "new" }))}>
              {t("availabilityHub.seasonal.add")}
            </Button>
          )
        }
      />
      <SeasonalBody scope={scope} address={address} />
    </div>
  );
}

AvailabilitySeasonalListPage.displayName = "AvailabilitySeasonalListPage";

interface BodyProps {
  readonly scope: AvailabilityScope;
  readonly address: (target: Target) => string;
}

/** Below the header: no venue, the load failure, loading, or the list. */
function SeasonalBody({ scope, address }: BodyProps) {
  const { t } = useTranslation();
  const { venueId, state, serviceDate, load, loadError, refresh } = scope;
  if (load === "noVenue") {
    return (
      <Text variant="body" color="secondary">
        {t("availability.noVenue")}
      </Text>
    );
  }
  if (load === "error") {
    return (
      <ErrorRetryBanner
        title={t("availability.loadError")}
        error={loadError ?? t("availabilityHub.hub.loadErrorDetail")}
        onRetry={refresh}
      />
    );
  }
  if (load === "loading") {
    return (
      <div role="status" aria-label={t("availabilityHub.seasonal.loading")}>
        <SkeletonGroup>
          <Skeleton variant="text" lines={4} />
        </SkeletonGroup>
      </div>
    );
  }
  return (
    <SeasonalList
      venueId={venueId}
      state={state}
      serviceDate={serviceDate}
      scope={scope}
      address={address}
    />
  );
}

interface ListProps extends BodyProps {
  readonly venueId: string;
  readonly state: AvailabilityConfigState;
  readonly serviceDate: string;
}

function SeasonalList({ venueId, state, serviceDate, scope, address }: ListProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { config } = state;
  const usage = useUsageText(config);
  const saver = useScheduleSave();
  const [deleting, setDeleting] = useState<Schedule | null>(null);
  const sets = visibleSchedules(config, serviceDate).filter((s) => !s.isRegular);
  const canCompare = compareServiceOptions(config, serviceDate).length > 0;

  const confirmDelete = async () => {
    if (!deleting) return;
    const saved = await saver.save(
      venueId,
      state,
      // With the config, a set that is over takes its ended assignments and rules with it.
      buildDeleteScheduleChanges(deleting.id, config),
      "replace"
    );
    if (saved) scope.offerUndo(t("availabilitySchedules.deleted", { name: deleting.name }), saved);
    setDeleting(null);
  };

  return (
    <div className={styles.body}>
      <SaveFailure messages={saver.failure} stranded={saver.stranded} />
      {sets.length === 0 ? (
        <Text variant="body" color="secondary">
          {t("availabilityHub.seasonal.empty")}
        </Text>
      ) : (
        <ul className={styles.list}>
          {sets.map((schedule) => {
            // Only uses that reach today block Delete, so only they make the reason.
            const uses = scheduleUsesFrom(config, schedule.id, serviceDate);
            return (
              <SeasonalItem
                key={schedule.id}
                schedule={schedule}
                where={usage(schedule)}
                unused={isScheduleUnused(config, schedule.id, serviceDate)}
                rulesOnly={uses.assignments === 0 ? uses.dateRules : null}
                editable={scope.isManager}
                address={address}
                onDelete={() => setDeleting(schedule)}
              />
            );
          })}
        </ul>
      )}
      {canCompare && scope.isManager && (
        <div>
          <Button
            variant="secondary"
            onClick={() => navigate(address({ view: "seasonal", screen: "compare" }))}
          >
            {t("availabilityHub.seasonal.compare")}
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={deleting !== null}
        variant="destructive"
        title={t("availabilitySchedules.deleteTitle", { name: deleting?.name ?? "" })}
        description={t("availabilitySchedules.deleteDescription")}
        confirmLabel={t("availabilitySchedules.delete")}
        cancelLabel={t("availabilitySchedules.cancel")}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

interface ItemProps {
  readonly schedule: Schedule;
  readonly where: string;
  readonly unused: boolean;
  /**
   * No assignment reaches today: whatever blocks Delete is this many Use schedule rules. `null`
   * when an assignment still reaches today.
   */
  readonly rulesOnly: number | null;
  readonly editable: boolean;
  readonly address: (target: Target) => string;
  readonly onDelete: () => void;
}

function SeasonalItem(props: ItemProps) {
  const { schedule, where, unused, rulesOnly, editable, address, onDelete } = props;
  const { t } = useTranslation();
  const reasonId = useId();
  const name = scheduleNameText(schedule.name, t);
  return (
    <li>
      <Card variant="flat" title={name} subtitle={where} className={styles.item}>
        {editable && (
          <div className={styles.actions}>
            <Link
              to={address({ view: "seasonal", screen: "edit", scheduleId: schedule.id })}
              className={styles.link}
              aria-label={t("availabilitySchedules.editNamed", { name })}
            >
              {t("availabilitySchedules.edit")}
            </Link>
            <Link
              to={address({ view: "seasonal", screen: "new", copy: schedule.id })}
              className={styles.link}
              aria-label={t("availabilitySchedules.duplicateNamed", { name })}
            >
              {t("availabilitySchedules.duplicate")}
            </Link>
            <Button
              variant="ghost"
              size="sm"
              disabled={!unused}
              aria-describedby={unused ? undefined : reasonId}
              aria-label={t("availabilitySchedules.deleteNamed", { name })}
              onClick={onDelete}
            >
              {t("availabilitySchedules.delete")}
            </Button>
          </div>
        )}
        {editable && !unused && (
          <Text id={reasonId} as="p" variant="caption" color="secondary" className={styles.reason}>
            {rulesOnly === null
              ? t("availabilityHub.seasonal.cantDelete", { where })
              : t("availabilityHub.seasonal.cantDeleteRules", {
                  where: t("availabilitySchedules.usedByRules", { count: rulesOnly }),
                })}
          </Text>
        )}
      </Card>
    </li>
  );
}
