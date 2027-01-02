import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  EmptyState,
  Heading,
  Input,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Tag,
  Text,
  useToast,
} from "@mattbutlerengineering/rialto";
import { regularScheduleOn } from "@mbe/availability";
import type { Seating, WeeklySchedule, WeeklyScheduleService } from "@mbe/types";
import {
  useAvailabilityConfigV2,
  useSaveAvailabilityConfigV2,
} from "../hooks/useAvailabilityV2.js";
import { useAvailabilityUndo } from "../hooks/useAvailabilityUndo.js";
import { useAvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { SETTLE_AFTER_RESTORE, useFocusAfter } from "../hooks/useFocusAfter.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { RefreshFailedBanner } from "../components/RefreshFailedBanner.js";
import { blocksPage } from "../lib/blocks-page.js";
import {
  toClock,
  type LinkedTimes,
} from "../components/availability/service-fields/service-times.js";
import {
  EditedTimesRow,
  editedHoursOf,
  editedTimesOf,
} from "../components/availability/service-fields/EditedTimesRow.js";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { FixedSeatingTimes } from "../components/availability/service-fields/ServiceOptions.js";
import { ServicePacingFields } from "../components/availability/ServicePacingFields.js";
import {
  ServicePartyAndDurationFields,
  buildServiceRulesPatch,
  durationRulesToDraft,
  getServiceRulesDraftError,
  partyRangeToDraft,
  type DurationRuleDraft,
  type PartyRangeDraft,
} from "../components/availability/ServicePartyAndDurationFields.js";
import { availabilityPath } from "../components/availability/availability-address.js";
import {
  WEEKDAY_ORDER,
  buildDefaultMatrix,
  applyServiceRowEdits,
  buildFutureRegularTransition,
  compareSchedules,
  duplicateWeeklySchedule,
  getAlternateSchedules,
  getDefaultSchedule,
  groupServiceDays,
  scheduleReferences,
  serviceRowEdits,
  upsertWeekdayService,
  type ServiceDayGroup,
  type ServiceRowEdits,
  type WeekdayServicePatch,
} from "../components/availability/v2/schedule-v2.js";
import { describeV2Refusal } from "../components/availability/v2/conflict-v2.js";
import { useUnsavedChanges } from "../hooks/useUnsavedChanges.js";
import styles from "./AvailabilityV2Pages.module.css";

interface EditingCell {
  readonly scheduleId: string;
  readonly venueServiceId: string;
  readonly serviceName: string;
  /** The days of the row being edited, and those of them the edit applies to. */
  readonly groupDays: readonly number[];
  readonly weekdays: readonly number[];
  /** Whether those days run the service now, so it can be removed from them. */
  readonly running: boolean;
  times: LinkedTimes;
  interval: string;
  /** Fixed seating times, kept as they are; the interval is then not asked for. */
  readonly fixedSeating: Extract<Seating, { fixed: unknown }> | null;
  online: boolean;
  phone: boolean;
  pacingCovers: string;
  pacingWindow: number;
  buffer: string | undefined;
  partyRange: PartyRangeDraft;
  durationRules: DurationRuleDraft[];
}

function weekdayDate(weekday: number): string {
  // 2027-01-03 is a Sunday (weekday 0) through 2027-01-09 Saturday (weekday 6).
  return `2027-01-0${3 + weekday}`;
}

/**
 * ADR-041 Concept 1 (Weekly schedules): default 7-day service matrix
 * with pacing and bufferMinutes, future regular-hours transition drawer, named
 * alternate templates, and Compare Services (ADR-041 V2).
 */
export function AvailabilitySchedulesPage() {
  const { t } = useTranslation();
  const scope = useAvailabilityScope();
  const format = useVenueFormat();
  const weekdayName = (weekday: number, style: "short" | "long") =>
    format.formatCalendarDate(weekdayDate(weekday), { weekday: style });
  /** "Mon – Fri", "Tue, Thu" or "Mon – Wed, Sat". */
  const daysText = (weekdays: readonly number[], style: "short" | "long") => {
    const runs: number[][] = [];
    for (const weekday of weekdays) {
      const run = runs.at(-1);
      const last = run?.at(-1);
      if (run && last !== undefined && (last + 1) % 7 === weekday) run.push(weekday);
      else runs.push([weekday]);
    }
    return runs
      .map((run) =>
        run.length > 2
          ? `${weekdayName(run[0]!, style)} – ${weekdayName(run.at(-1)!, style)}`
          : run.map((weekday) => weekdayName(weekday, style)).join(", ")
      )
      .join(", ");
  };
  /** "Edit: Dinner, Monday": the page repeats these buttons for every service. */
  const dayAction = (
    action: "edit" | "addServiceDay",
    service: string,
    weekdays: readonly number[]
  ) =>
    t("availabilityV2.schedules.dayAction", {
      action: t(`availabilityV2.schedules.${action}`),
      service,
      day: daysText(weekdays, "long"),
    });
  /** A narrow cell breaks at the dash, never between a time and its AM or PM. */
  const clock = (minute: number) =>
    format.formatLocalTime(toClock(minute)).replaceAll(" ", "\u00a0");
  const hoursText = (row: { opensAt: number; closesAt: number }) =>
    `${clock(row.opensAt)} – ${clock(row.closesAt)}`;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { toast } = useToast();
  const offerUndo = useAvailabilityUndo();
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  const configQuery = useAvailabilityConfigV2({ venueId: scope.venueId });
  const saveConfig = useSaveAvailabilityConfigV2();
  // A button waiting for a save keeps focus: aria-disabled, with the press ignored (ADR-057).
  const savingNow = saveConfig.isPending || undefined;

  const [unsaved, setUnsaved] = useState<{ venueId: string; edits: ServiceRowEdits } | null>(null);
  const edits = unsaved?.venueId === scope.venueId ? unsaved.edits : null;
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null);
  const [futureOpen, setFutureOpen] = useState(false);
  const [futureName, setFutureName] = useState("");
  const [futureStart, setFutureStart] = useState(scope.today);
  const [newAltOpen, setNewAltOpen] = useState(false);
  const [newAltName, setNewAltName] = useState("");
  const [compareServiceId, setCompareServiceId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const v2 = configQuery.data ?? null;
  const effectiveConfig = useMemo(() => {
    if (!v2) return null;
    if (!edits) return v2.config;
    return {
      ...v2.config,
      weeklyScheduleServices: applyServiceRowEdits(v2.config.weeklyScheduleServices, edits),
    };
  }, [v2, edits]);

  const defaultSchedule = effectiveConfig ? getDefaultSchedule(effectiveConfig) : null;
  const regularSchedule = effectiveConfig ? regularScheduleOn(effectiveConfig, scope.today) : null;
  const alternates = effectiveConfig ? getAlternateSchedules(effectiveConfig) : [];
  const selectedId = params.get("schedule");
  const activeSchedule: WeeklySchedule | null =
    (selectedId
      ? effectiveConfig?.weeklySchedules.find((s) => s.id === selectedId && !s.archivedAt)
      : null) ?? regularSchedule;
  const compareMode = params.get("view") === "compare";

  const matrix = useMemo(
    () =>
      effectiveConfig && activeSchedule
        ? buildDefaultMatrix(effectiveConfig, activeSchedule.id)
        : [],
    [effectiveConfig, activeSchedule]
  );

  const openCellEditor = (
    scheduleId: string,
    venueServiceId: string,
    serviceName: string,
    { weekdays, service: existing }: ServiceDayGroup
  ) => {
    if (savingNow) return;
    const interval =
      existing && "interval" in existing.seating ? String(existing.seating.interval) : "15";
    setEditingCell({
      scheduleId,
      venueServiceId,
      serviceName,
      groupDays: weekdays,
      // Several days without the service: staff pick which ones get it.
      weekdays: existing || weekdays.length === 1 ? weekdays : [],
      running: existing !== null,
      times: editedTimesOf(existing ?? { opensAt: 1020, lastSeatingAt: 1290, closesAt: 1380 }),
      interval,
      fixedSeating: existing && "fixed" in existing.seating ? existing.seating : null,
      online: existing ? existing.bookingTypes.includes("online") : true,
      phone: existing ? existing.bookingTypes.includes("phone") : true,
      pacingCovers: existing?.rules?.pacing ? String(existing.rules.pacing.covers) : "",
      pacingWindow: existing?.rules?.pacing?.windowMinutes ?? 30,
      buffer:
        existing?.rules?.bufferMinutes !== undefined
          ? String(existing.rules.bufferMinutes)
          : undefined,
      partyRange: partyRangeToDraft(existing?.rules?.partyRange),
      durationRules: durationRulesToDraft(existing?.rules?.durationRules),
    });
  };

  const keepEdits = (rows: readonly WeeklyScheduleService[]) => {
    if (!scope.venueId || !v2) return;
    const next = serviceRowEdits(v2.config.weeklyScheduleServices, rows);
    setUnsaved(next && { venueId: scope.venueId, edits: next });
  };

  /** Writes `patch` to the ticked days, or takes the service off them, and closes the drawer. */
  const setEditedDays = (patch: WeekdayServicePatch | null) => {
    if (!effectiveConfig || !editingCell) return;
    const { scheduleId, venueServiceId, weekdays } = editingCell;
    const next = weekdays.reduce<readonly WeeklyScheduleService[]>(
      (rows, weekday) =>
        upsertWeekdayService(rows, scheduleId, venueServiceId, weekday, patch, () =>
          crypto.randomUUID()
        ),
      effectiveConfig.weeklyScheduleServices
    );
    keepEdits(next);
    setEditingCell(null);
    // The row that opened the drawer may have split or joined another.
    const edited = buildDefaultMatrix(
      { ...effectiveConfig, weeklyScheduleServices: [...next] },
      scheduleId
    ).find((row) => row.venueServiceId === venueServiceId);
    const row = groupServiceDays(edited?.days ?? {}).find((g) => g.weekdays.includes(weekdays[0]!));
    focusAfter(
      { kind: "firstIn", testId: `service-day-${venueServiceId}-${row?.weekdays[0]}` },
      SETTLE_AFTER_RESTORE
    );
  };

  const applyCellEdit = () => {
    if (!effectiveConfig || !editingCell) return;
    const hours = editedHoursOf(editingCell.times);
    if (!hours) return;
    const interval = Math.max(1, Math.min(240, Number(editingCell.interval) || 15));
    const bookingTypes: ("online" | "phone")[] = [
      ...(editingCell.online ? (["online"] as const) : []),
      ...(editingCell.phone ? (["phone"] as const) : []),
    ];
    const rules = buildServiceRulesPatch({
      pacingCovers: editingCell.pacingCovers,
      pacingWindow: editingCell.pacingWindow,
      buffer: editingCell.buffer,
      partyRange: editingCell.partyRange,
      durationRules: editingCell.durationRules,
    });

    const patch: WeekdayServicePatch = {
      ...hours,
      seating: editingCell.fixedSeating ?? { version: 1, interval },
      bookingTypes,
      ...(rules ? { rules } : {}),
    };
    setEditedDays(patch);
  };

  const handleSaveMatrix = async () => {
    if (!scope.venueId || !v2 || !effectiveConfig || !edits) return;
    setError(null);
    // Compared again with what is stored now, which may have moved since the edits were made.
    const current = serviceRowEdits(
      v2.config.weeklyScheduleServices,
      effectiveConfig.weeklyScheduleServices
    );
    if (!current) {
      setUnsaved(null);
      return;
    }
    const { changed, removedIds } = current;
    try {
      await saveConfig.mutateAsync({
        venueId: scope.venueId,
        body: {
          expectedVersion: v2.version,
          changes: {
            upsert: changed.length > 0 ? { weeklyScheduleServices: changed } : {},
            remove: removedIds.length > 0 ? { weeklyScheduleServices: removedIds } : {},
          },
        },
      });
      setUnsaved(null);
      toast({ title: t("availabilityV2.schedules.saved"), variant: "success" });
    } catch (err) {
      setError(describeV2Refusal(err, t));
    }
  };

  const closeForms = () => {
    if (savingNow) return;
    setError(null);
    setFutureOpen(false);
    setNewAltOpen(false);
  };

  const handleFutureTransition = async () => {
    // The new hours start as a copy of the week they take over from.
    const replaced = effectiveConfig && regularScheduleOn(effectiveConfig, futureStart);
    if (!scope.venueId || !v2 || !effectiveConfig || !replaced || !futureName.trim()) return;
    setError(null);
    const transition = buildFutureRegularTransition({
      config: effectiveConfig,
      name: futureName,
      startsOn: futureStart,
      servicesFrom: replaced.id,
      newScheduleId: crypto.randomUUID(),
      newExceptionId: crypto.randomUUID(),
      newServiceRowId: () => crypto.randomUUID(),
    });
    try {
      await saveConfig.mutateAsync({
        venueId: scope.venueId,
        body: {
          expectedVersion: v2.version,
          changes: { upsert: transition, remove: {} },
        },
      });
      setFutureOpen(false);
      setFutureName("");
      toast({ title: t("availabilityV2.schedules.saved"), variant: "success" });
    } catch (err) {
      setError(describeV2Refusal(err, t));
    }
  };

  const handleCreateAlternate = async () => {
    if (!scope.venueId || !v2 || !effectiveConfig || !regularSchedule || !newAltName.trim()) return;
    setError(null);
    const dup = duplicateWeeklySchedule(
      effectiveConfig,
      regularSchedule.id,
      newAltName,
      crypto.randomUUID(),
      () => crypto.randomUUID()
    );
    try {
      await saveConfig.mutateAsync({
        venueId: scope.venueId,
        body: {
          expectedVersion: v2.version,
          changes: {
            upsert: {
              weeklySchedules: [dup.schedule],
              weeklyScheduleServices: dup.services,
            },
            remove: {},
          },
        },
      });
      setNewAltOpen(false);
      setNewAltName("");
      toast({ title: t("availabilityV2.schedules.saved"), variant: "success" });
    } catch (err) {
      setError(describeV2Refusal(err, t));
    }
  };

  const handleDuplicate = async (schedule: WeeklySchedule) => {
    if (!scope.venueId || !v2 || !effectiveConfig) return;
    setError(null);
    const dup = duplicateWeeklySchedule(
      effectiveConfig,
      schedule.id,
      t("availabilitySchedules.copyName", { name: schedule.name }),
      crypto.randomUUID(),
      () => crypto.randomUUID()
    );
    try {
      await saveConfig.mutateAsync({
        venueId: scope.venueId,
        body: {
          expectedVersion: v2.version,
          changes: {
            upsert: {
              weeklySchedules: [dup.schedule],
              weeklyScheduleServices: dup.services,
            },
            remove: {},
          },
        },
      });
      toast({ title: t("availabilityV2.schedules.saved"), variant: "success" });
    } catch (err) {
      setError(describeV2Refusal(err, t));
    }
  };

  const handleDeleteAlternate = async (schedule: WeeklySchedule) => {
    if (!scope.venueId || !v2) return;
    setError(null);
    try {
      const saved = await saveConfig.mutateAsync({
        venueId: scope.venueId,
        body: {
          expectedVersion: v2.version,
          changes: { upsert: {}, remove: { weeklySchedules: [schedule.id] } },
        },
      });
      offerUndo({ venueId: scope.venueId, title: t("availabilityV2.schedules.saved"), saved });
    } catch (err) {
      setError(describeV2Refusal(err, t));
    }
  };

  const cellChanged = useUnsavedChanges(
    editingCell,
    editingCell &&
      `${editingCell.scheduleId}:${editingCell.venueServiceId}:${editingCell.groupDays}`
  );
  const futureChanged = useUnsavedChanges({ futureName, futureStart }, futureOpen);

  if (!scope.venueId) {
    return (
      <>
        <PageHeader title={t("availabilityV2.routes.schedules")} />
        <PageBody>
          <Text color="secondary">{t("availabilityV2.common.noVenue")}</Text>
        </PageBody>
      </>
    );
  }

  if (blocksPage(configQuery.error, configQuery.data)) {
    return (
      <>
        <PageHeader title={t("availabilityV2.routes.schedules")} />
        <PageBody>
          <ErrorRetryBanner
            title={t("availabilityV2.common.loadError")}
            error={describeV2Refusal(configQuery.error, t)}
            onRetry={() => void configQuery.refetch()}
          />
        </PageBody>
      </>
    );
  }

  if (configQuery.isLoading || !effectiveConfig) {
    return (
      <div role="status" aria-label={t("availabilityV2.common.loading")}>
        <PageHeader title={t("availabilityV2.routes.schedules")} />
        <PageBody>
          <SkeletonGroup>
            <Skeleton variant="text" lines={5} />
          </SkeletonGroup>
        </PageBody>
      </div>
    );
  }

  const allSchedules = [...(defaultSchedule ? [defaultSchedule] : []), ...alternates];
  const activeServices = effectiveConfig.venueServices.filter((s) => !s.archivedAt);
  const chosenCompareService = compareServiceId || activeServices[0]?.id || "";
  const comparison = chosenCompareService
    ? compareSchedules(effectiveConfig, chosenCompareService, allSchedules)
    : [];

  // Shown where the save was pressed: in the open form, else on the page.
  const saveError = error && (
    <Alert variant="error" title={t("alertTitle.saveFailed")}>
      {error}
    </Alert>
  );

  return (
    <div data-testid="schedules-v2-page">
      <PageHeader
        title={t("availabilityV2.routes.schedules")}
        aside={
          <div className={styles.headerActions}>
            <Button
              variant="secondary"
              onClick={() => setParams(compareMode ? {} : { view: "compare" }, { replace: true })}
            >
              {compareMode
                ? t("availabilityV2.schedules.hideComparison")
                : t("availabilityV2.schedules.compare")}
            </Button>
            {edits ? (
              <Button
                variant="primary"
                aria-disabled={savingNow}
                onClick={() => !savingNow && void handleSaveMatrix()}
              >
                {t("availabilityV2.schedules.save")}
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => {
                  setError(null);
                  setNewAltOpen(true);
                }}
              >
                {t("availabilityV2.schedules.newAlternate")}
              </Button>
            )}
          </div>
        }
        asideBesideTitle
      />
      <PageBody>
        <RefreshFailedBanner
          error={configQuery.error}
          data={configQuery.data}
          onRetry={() => void configQuery.refetch()}
        />

        {!futureOpen && !newAltOpen && saveError}

        {compareMode ? (
          <section className={styles.section} data-testid="compare-services-section">
            <Select
              label={t("availabilityV2.schedules.service")}
              value={chosenCompareService}
              options={activeServices.map((s) => ({ value: s.id, label: s.name }))}
              onChange={setCompareServiceId}
            />
            {allSchedules.length === 0 ? (
              <EmptyState
                illustration="availability-schedules"
                heading={t("availabilityV2.schedules.compareEmpty")}
                description={t("availabilityV2.schedules.compareEmptyDescription")}
                headingLevel={3}
              />
            ) : (
              <div className={styles.matrixScroll}>
                <table className={styles.matrix}>
                  <thead>
                    <tr>
                      <th scope="col">{t("availabilityV2.schedules.schedule")}</th>
                      {WEEKDAY_ORDER.map((d) => (
                        <th key={d} scope="col">
                          {format.formatCalendarDate(weekdayDate(d), { weekday: "short" })}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {allSchedules.map((sch) => (
                      <tr key={sch.id}>
                        <td>
                          <Text variant="body">{sch.name}</Text>
                        </td>
                        {comparison.map((row) => {
                          const cell = row.bySchedule[sch.id];
                          return (
                            <td key={row.weekday}>
                              {cell ? (
                                <Text variant="caption">{hoursText(cell)}</Text>
                              ) : (
                                <Text variant="caption" color="secondary">
                                  {t("availabilityV2.schedules.closed")}
                                </Text>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : (
          <>
            <section className={styles.section}>
              <div className={styles.card}>
                <div className={styles.cardMeta}>
                  <Heading level={2} size={5}>
                    {activeSchedule?.name ?? t("availabilityV2.schedules.defaultHeading")}
                  </Heading>
                  {activeSchedule?.isDefault && (
                    <Tag>{t("availabilityV2.schedules.defaultHeading")}</Tag>
                  )}
                </div>
                <div className={styles.rowActions}>
                  {activeSchedule && activeSchedule.id !== regularSchedule?.id && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setParams({}, { replace: true })}
                    >
                      {t("availabilityV2.schedules.backToSchedules")}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setError(null);
                      setFutureOpen(true);
                    }}
                  >
                    {t("availabilityV2.schedules.futureChange")}
                  </Button>
                </div>
              </div>

              {!activeSchedule || matrix.length === 0 ? (
                <EmptyState
                  illustration="availability-schedules"
                  heading={t("availabilityV2.schedules.emptyVenue")}
                  description={t("availabilityV2.schedules.emptyVenueDescription")}
                  headingLevel={3}
                />
              ) : (
                <ul className={styles.cardList}>
                  {matrix.map((row) => (
                    <li key={row.venueServiceId} className={styles.serviceWeek}>
                      <Heading level={3} size={6}>
                        {row.name}
                      </Heading>
                      {groupServiceDays(row.days).map((group, _index, groups) => (
                        <div
                          key={group.weekdays[0]}
                          data-testid={`service-day-${row.venueServiceId}-${group.weekdays[0]}`}
                          className={styles.dayRow}
                        >
                          <div className={styles.cardMeta}>
                            <Text variant="body">{daysText(group.weekdays, "short")}</Text>
                            <Text variant="caption" color={group.service ? undefined : "secondary"}>
                              {group.service
                                ? hoursText(group.service)
                                : t("availabilityV2.schedules.closed")}
                            </Text>
                            {group.service &&
                            groups.some(
                              (other) =>
                                other !== group &&
                                other.service &&
                                hoursText(other.service) === hoursText(group.service!)
                            ) ? (
                              <Text variant="caption" color="secondary">
                                {t("availabilityV2.schedules.sameHours")}
                              </Text>
                            ) : null}
                            {group.service?.rules?.bufferMinutes ? (
                              <Text variant="caption" color="secondary">
                                {t("availabilityHub.serviceFields.minutes", {
                                  minutes: group.service.rules.bufferMinutes,
                                })}
                              </Text>
                            ) : null}
                          </div>
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-disabled={savingNow}
                            aria-label={dayAction(
                              group.service ? "edit" : "addServiceDay",
                              row.name,
                              group.weekdays
                            )}
                            onClick={() =>
                              openCellEditor(activeSchedule.id, row.venueServiceId, row.name, group)
                            }
                          >
                            {t(
                              group.service
                                ? "availabilityV2.schedules.edit"
                                : "availabilityV2.schedules.addServiceDay"
                            )}
                          </Button>
                        </div>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className={styles.section}>
              <Heading level={2} size={5}>
                {t("availabilityV2.schedules.alternatesHeading")}
              </Heading>
              {alternates.length === 0 ? (
                <EmptyState
                  illustration="availability-schedules"
                  size="sm"
                  heading={t("availabilityV2.schedules.noAlternates")}
                  description={t("availabilityV2.schedules.alternatesHeading")}
                />
              ) : (
                <ul className={styles.cardList}>
                  {alternates.map((alt) => {
                    const refs = scheduleReferences(effectiveConfig.dateExceptions, alt.id);
                    return (
                      <li key={alt.id} className={styles.card}>
                        <div className={styles.cardMeta}>
                          <Text variant="body">{alt.name}</Text>
                          {refs.length > 0 && (
                            <Text variant="caption" color="secondary">
                              {t("availabilityV2.schedules.deleteBlocked", { count: refs.length })}
                            </Text>
                          )}
                        </div>
                        <div className={styles.rowActions}>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setParams({ schedule: alt.id }, { replace: true })}
                          >
                            {t("availabilityV2.schedules.edit")}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-disabled={savingNow}
                            onClick={() => !savingNow && void handleDuplicate(alt)}
                          >
                            {t("availabilityV2.schedules.duplicate")}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              void navigate(
                                `${availabilityPath({ view: "exceptions" })}?useSchedule=${encodeURIComponent(alt.id)}`
                              )
                            }
                          >
                            {t("availabilityV2.schedules.applyToDates")}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={refs.length > 0}
                            aria-disabled={savingNow}
                            onClick={() => !savingNow && void handleDeleteAlternate(alt)}
                          >
                            {t("availabilityV2.schedules.delete")}
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}

        {editingCell && (
          <Drawer
            open
            onClose={() => setEditingCell(null)}
            hasUnsavedChanges={cellChanged && !savingNow}
            title={`${editingCell.serviceName} · ${daysText(editingCell.groupDays, "short")}`}
            footer={
              <div className={styles.drawerFooter}>
                {editingCell.running && (
                  <Button
                    variant="secondary"
                    disabled={editingCell.weekdays.length === 0}
                    onClick={() => setEditedDays(null)}
                  >
                    {t("availabilityV2.schedules.removeServiceDay")}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => setEditingCell(null)}>
                  {t("availabilityV2.common.cancel")}
                </Button>
                <Button
                  variant="primary"
                  disabled={
                    editingCell.weekdays.length === 0 ||
                    editedHoursOf(editingCell.times) === null ||
                    getServiceRulesDraftError(editingCell.partyRange, editingCell.durationRules) !==
                      null
                  }
                  onClick={applyCellEdit}
                >
                  {t("availabilityV2.common.confirm")}
                </Button>
              </div>
            }
          >
            <Stack gap="md">
              {editingCell.groupDays.length > 1 && (
                <div
                  role="group"
                  aria-label={t("availabilityV2.schedules.days")}
                  aria-describedby="cell-days-hint"
                >
                  <div className={styles.weekdayChips}>
                    {editingCell.groupDays.map((weekday) => (
                      <Checkbox
                        key={weekday}
                        label={weekdayName(weekday, "long")}
                        checked={editingCell.weekdays.includes(weekday)}
                        onCheckedChange={(checked) =>
                          setEditingCell({
                            ...editingCell,
                            weekdays: editingCell.groupDays.filter((d) =>
                              d === weekday ? checked : editingCell.weekdays.includes(d)
                            ),
                          })
                        }
                      />
                    ))}
                  </div>
                  <Text id="cell-days-hint" variant="caption" color="secondary">
                    {editingCell.weekdays.length === 0
                      ? t("availabilityV2.schedules.daysNone")
                      : editingCell.running && t("availabilityV2.schedules.daysHint")}
                  </Text>
                </div>
              )}
              <EditedTimesRow
                times={editingCell.times}
                onChange={(times) => setEditingCell({ ...editingCell, times })}
                idScope="cell-hours"
              />
              {editingCell.fixedSeating ? (
                <FixedSeatingTimes fixed={editingCell.fixedSeating.fixed} />
              ) : (
                <div className={styles.formGrid}>
                  <Input
                    label={t("availabilityV2.schedules.interval")}
                    value={editingCell.interval}
                    inputMode="numeric"
                    onChange={(e) => setEditingCell({ ...editingCell, interval: e.target.value })}
                  />
                </div>
              )}
              <div className={styles.rowActions}>
                <Checkbox
                  label={t("availabilityV2.schedules.online")}
                  checked={editingCell.online}
                  onCheckedChange={(online) => setEditingCell({ ...editingCell, online })}
                />
                <Checkbox
                  label={t("availabilityV2.schedules.phone")}
                  checked={editingCell.phone}
                  onCheckedChange={(phone) => setEditingCell({ ...editingCell, phone })}
                />
              </div>
              <ServicePacingFields
                idScope={`v2-${editingCell.venueServiceId}-${editingCell.groupDays[0]}`}
                pacing={
                  editingCell.pacingCovers
                    ? { covers: editingCell.pacingCovers, windowMinutes: editingCell.pacingWindow }
                    : undefined
                }
                onChange={(next) =>
                  setEditingCell({
                    ...editingCell,
                    pacingCovers: next?.covers ?? "",
                    pacingWindow: next?.windowMinutes ?? 30,
                  })
                }
                buffer={editingCell.buffer}
                onBufferChange={(buffer) => setEditingCell({ ...editingCell, buffer })}
              />
              <ServicePartyAndDurationFields
                idScope={`v2-${editingCell.venueServiceId}-${editingCell.groupDays[0]}`}
                partyRange={editingCell.partyRange}
                onPartyRangeChange={(partyRange) => setEditingCell({ ...editingCell, partyRange })}
                durationRules={editingCell.durationRules}
                onDurationRulesChange={(durationRules) =>
                  setEditingCell({ ...editingCell, durationRules })
                }
              />
            </Stack>
          </Drawer>
        )}

        {futureOpen && (
          <Drawer
            open
            onClose={closeForms}
            hasUnsavedChanges={futureChanged && !savingNow}
            title={t("availabilityV2.schedules.futureTitle")}
            footer={
              <div className={styles.drawerFooter}>
                <Button variant="secondary" aria-disabled={savingNow} onClick={closeForms}>
                  {t("availabilityV2.common.cancel")}
                </Button>
                <Button
                  variant="primary"
                  disabled={!futureName.trim() || !futureStart}
                  aria-disabled={savingNow}
                  onClick={() => !savingNow && void handleFutureTransition()}
                >
                  {t("availabilityV2.schedules.futureConfirm")}
                </Button>
              </div>
            }
          >
            <Stack gap="md">
              {saveError}
              <Text variant="caption" color="secondary">
                {t("availabilityV2.schedules.futureHint")}
              </Text>
              <Input
                label={t("availabilityV2.schedules.futureName")}
                value={futureName}
                onChange={(e) => setFutureName(e.target.value)}
              />
              <Input
                label={t("availabilityV2.schedules.futureStart")}
                type="date"
                value={futureStart}
                onChange={(e) => setFutureStart(e.target.value)}
              />
            </Stack>
          </Drawer>
        )}

        {newAltOpen && (
          <Drawer
            open
            onClose={closeForms}
            hasUnsavedChanges={Boolean(newAltName.trim()) && !savingNow}
            title={t("availabilityV2.schedules.newAlternate")}
            footer={
              <div className={styles.drawerFooter}>
                <Button variant="secondary" aria-disabled={savingNow} onClick={closeForms}>
                  {t("availabilityV2.common.cancel")}
                </Button>
                <Button
                  variant="primary"
                  disabled={!newAltName.trim()}
                  aria-disabled={savingNow}
                  onClick={() => !savingNow && void handleCreateAlternate()}
                >
                  {t("availabilityV2.schedules.save")}
                </Button>
              </div>
            }
          >
            <Stack gap="md">
              {saveError}
              <Input
                label={t("availabilityV2.schedules.futureName")}
                value={newAltName}
                onChange={(e) => setNewAltName(e.target.value)}
              />
            </Stack>
          </Drawer>
        )}
      </PageBody>
    </div>
  );
}

AvailabilitySchedulesPage.displayName = "AvailabilitySchedulesPage";
