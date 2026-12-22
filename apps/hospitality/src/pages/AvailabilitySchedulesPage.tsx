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
import type { WeeklySchedule, WeeklyScheduleService } from "@mbe/types";
import {
  useAvailabilityConfigV2,
  usePreviewAvailabilityV2,
  useSaveAvailabilityConfigV2,
} from "../hooks/useAvailabilityV2.js";
import { useAvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageHeader } from "../components/PageHeader.js";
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
  buildFutureRegularTransition,
  compareSchedules,
  duplicateWeeklySchedule,
  getAlternateSchedules,
  getDefaultSchedule,
  scheduleReferences,
  upsertWeekdayService,
  type WeekdayServicePatch,
} from "../components/availability/v2/schedule-v2.js";
import { describeV2Refusal } from "../components/availability/v2/conflict-v2.js";
import styles from "./AvailabilityV2Pages.module.css";

interface EditingCell {
  readonly scheduleId: string;
  readonly venueServiceId: string;
  readonly serviceName: string;
  readonly weekday: number;
  opensAt: string;
  lastSeatingAt: string;
  closesAt: string;
  interval: string;
  online: boolean;
  phone: boolean;
  pacingCovers: string;
  pacingWindow: number;
  buffer: string | undefined;
  partyRange: PartyRangeDraft;
  durationRules: DurationRuleDraft[];
}

function toHHMM(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function parseHHMM(value: string, fallback: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 29 || m > 59) return fallback;
  return h * 60 + m;
}

function weekdayDate(weekday: number): string {
  // 2027-01-03 is a Sunday (weekday 0) through 2027-01-09 Saturday (weekday 6).
  return `2027-01-0${3 + weekday}`;
}

/**
 * ADR-041 Concept 1 (Weekly schedules): default 7-day service matrix
 * with pacing and bufferMinutes, future regular-hours transition drawer, named
 * alternate templates, and Compare Services. Zero ScheduleAssignment / precedence / dayHours UI.
 */
export function AvailabilitySchedulesPage() {
  const { t } = useTranslation();
  const scope = useAvailabilityScope();
  const format = useVenueFormat();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { toast } = useToast();
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  const configQuery = useAvailabilityConfigV2({ venueId: scope.venueId });
  const saveConfig = useSaveAvailabilityConfigV2();
  const previewConfig = usePreviewAvailabilityV2();

  const [draftServices, setDraftServices] = useState<WeeklyScheduleService[] | null>(null);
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
    if (!draftServices) return v2.config;
    return { ...v2.config, weeklyScheduleServices: draftServices };
  }, [v2, draftServices]);

  const defaultSchedule = effectiveConfig ? getDefaultSchedule(effectiveConfig) : null;
  const alternates = effectiveConfig ? getAlternateSchedules(effectiveConfig) : [];
  const selectedId = params.get("schedule");
  const activeSchedule: WeeklySchedule | null =
    (selectedId
      ? effectiveConfig?.weeklySchedules.find((s) => s.id === selectedId && !s.archivedAt)
      : null) ?? defaultSchedule;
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
    weekday: number,
    existing: WeeklyScheduleService | null
  ) => {
    const interval =
      existing && "interval" in existing.seating ? String(existing.seating.interval) : "15";
    setEditingCell({
      scheduleId,
      venueServiceId,
      serviceName,
      weekday,
      opensAt: toHHMM(existing?.opensAt ?? 1020),
      lastSeatingAt: toHHMM(existing?.lastSeatingAt ?? 1290),
      closesAt: toHHMM(existing?.closesAt ?? 1380),
      interval,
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

  const applyCellEdit = () => {
    if (!effectiveConfig || !editingCell) return;
    const opensAt = parseHHMM(editingCell.opensAt, 1020);
    const closesAt = parseHHMM(editingCell.closesAt, 1380);
    const lastSeatingAt = parseHHMM(editingCell.lastSeatingAt, closesAt - 60);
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
      opensAt,
      lastSeatingAt,
      closesAt,
      seating: { version: 1, interval },
      bookingTypes,
      ...(rules ? { rules } : {}),
    };
    const next = upsertWeekdayService(
      effectiveConfig.weeklyScheduleServices,
      editingCell.scheduleId,
      editingCell.venueServiceId,
      editingCell.weekday,
      patch,
      () => crypto.randomUUID()
    );
    setDraftServices(next);
    setEditingCell(null);
  };

  const removeCell = (scheduleId: string, venueServiceId: string, weekday: number) => {
    if (!effectiveConfig) return;
    setDraftServices(
      upsertWeekdayService(
        effectiveConfig.weeklyScheduleServices,
        scheduleId,
        venueServiceId,
        weekday,
        null,
        () => crypto.randomUUID()
      )
    );
  };

  const handleSaveMatrix = async () => {
    if (!scope.venueId || !v2 || !draftServices) return;
    setError(null);
    const removedIds = v2.config.weeklyScheduleServices
      .filter((oldRow) => !draftServices.some((n) => n.id === oldRow.id))
      .map((r) => r.id);
    try {
      await saveConfig.mutateAsync({
        venueId: scope.venueId,
        body: {
          expectedVersion: v2.version,
          changes: {
            upsert: { weeklyScheduleServices: draftServices },
            remove: removedIds.length > 0 ? { weeklyScheduleServices: removedIds } : {},
          },
        },
      });
      setDraftServices(null);
      toast({ title: t("availabilityV2.schedules.saved"), variant: "success" });
    } catch (err) {
      setError(describeV2Refusal(err, t("alertTitle.saveFailed")));
    }
  };

  const handleFutureTransition = async () => {
    if (!scope.venueId || !v2 || !defaultSchedule || !futureName.trim()) return;
    setError(null);
    const transition = buildFutureRegularTransition({
      config: v2.config,
      name: futureName,
      startsOn: futureStart,
      servicesFrom: defaultSchedule.id,
      newScheduleId: crypto.randomUUID(),
      newExceptionId: crypto.randomUUID(),
      newServiceRowId: () => crypto.randomUUID(),
    });
    try {
      await previewConfig
        .mutateAsync({
          venueId: scope.venueId,
          body: {
            draft: {
              changes: {
                upsert: transition,
                remove: {},
              },
            },
            scope: { from: futureStart },
            focusDate: futureStart,
          },
        })
        .catch(() => null);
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
      setError(describeV2Refusal(err, t("alertTitle.saveFailed")));
    }
  };

  const handleCreateAlternate = async () => {
    if (!scope.venueId || !v2 || !defaultSchedule || !newAltName.trim()) return;
    setError(null);
    const dup = duplicateWeeklySchedule(
      v2.config,
      defaultSchedule.id,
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
      setError(describeV2Refusal(err, t("alertTitle.saveFailed")));
    }
  };

  const handleDuplicate = async (schedule: WeeklySchedule) => {
    if (!scope.venueId || !v2) return;
    setError(null);
    const dup = duplicateWeeklySchedule(
      v2.config,
      schedule.id,
      `${schedule.name} (copy)`,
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
      setError(describeV2Refusal(err, t("alertTitle.saveFailed")));
    }
  };

  const handleDeleteAlternate = async (schedule: WeeklySchedule) => {
    if (!scope.venueId || !v2) return;
    setError(null);
    try {
      await saveConfig.mutateAsync({
        venueId: scope.venueId,
        body: {
          expectedVersion: v2.version,
          changes: { upsert: {}, remove: { weeklySchedules: [schedule.id] } },
        },
      });
      toast({ title: t("availabilityV2.schedules.saved"), variant: "success" });
    } catch (err) {
      setError(describeV2Refusal(err, t("alertTitle.saveFailed")));
    }
  };

  if (!scope.venueId) {
    return (
      <div className={styles.page}>
        <PageHeader title={t("availabilityV2.routes.schedules")} />
        <Text color="secondary">{t("availabilityV2.common.noVenue")}</Text>
      </div>
    );
  }

  if (configQuery.error) {
    return (
      <div className={styles.page}>
        <PageHeader title={t("availabilityV2.routes.schedules")} />
        <ErrorRetryBanner
          title={t("availabilityV2.common.loadError")}
          error={describeV2Refusal(configQuery.error, t("availabilityV2.common.loadError"))}
          onRetry={() => void configQuery.refetch()}
        />
      </div>
    );
  }

  if (configQuery.isLoading || !effectiveConfig) {
    return (
      <div className={styles.page} role="status" aria-label={t("availabilityV2.common.loading")}>
        <PageHeader title={t("availabilityV2.routes.schedules")} />
        <SkeletonGroup>
          <Skeleton variant="text" lines={5} />
        </SkeletonGroup>
      </div>
    );
  }

  const allSchedules = [...(defaultSchedule ? [defaultSchedule] : []), ...alternates];
  const activeServices = effectiveConfig.venueServices.filter((s) => !s.archivedAt);
  const chosenCompareService = compareServiceId || activeServices[0]?.id || "";
  const comparison = chosenCompareService
    ? compareSchedules(effectiveConfig, chosenCompareService, allSchedules)
    : [];

  return (
    <div className={styles.page} data-testid="schedules-v2-page">
      <PageHeader
        title={t("availabilityV2.routes.schedules")}
        aside={
          <div className={styles.headerActions}>
            <Button
              variant="secondary"
              onClick={() => setParams(compareMode ? {} : { view: "compare" }, { replace: true })}
            >
              {compareMode
                ? t("availabilityV2.schedules.backToSchedules")
                : t("availabilityV2.schedules.compare")}
            </Button>
            {draftServices ? (
              <Button variant="primary" onClick={() => void handleSaveMatrix()}>
                {t("availabilityV2.schedules.save")}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setNewAltOpen(true)}>
                {t("availabilityV2.schedules.newAlternate")}
              </Button>
            )}
          </div>
        }
        asideBesideTitle
      />

      {error && (
        <Alert variant="error" title={t("alertTitle.saveFailed")}>
          {error}
        </Alert>
      )}

      {compareMode ? (
        <section className={styles.section} data-testid="compare-services-section">
          <Select
            label={t("availabilityV2.schedules.service")}
            value={chosenCompareService}
            options={activeServices.map((s) => ({ value: s.id, label: s.name }))}
            onChange={setCompareServiceId}
          />
          {allSchedules.length === 0 ? (
            <EmptyState heading={t("availabilityV2.schedules.compareEmpty")} headingLevel={3} />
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
                              <Text variant="caption">
                                {toHHMM(cell.opensAt)}–{toHHMM(cell.closesAt)}
                              </Text>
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
                {activeSchedule && !activeSchedule.isDefault && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setParams({}, { replace: true })}
                  >
                    {t("availabilityV2.schedules.backToSchedules")}
                  </Button>
                )}
                <Button variant="secondary" size="sm" onClick={() => setFutureOpen(true)}>
                  {t("availabilityV2.schedules.futureChange")}
                </Button>
              </div>
            </div>

            {!activeSchedule || matrix.length === 0 ? (
              <EmptyState heading={t("availabilityV2.schedules.emptyVenue")} headingLevel={3} />
            ) : (
              <div className={styles.matrixScroll}>
                <table className={styles.matrix}>
                  <thead>
                    <tr>
                      <th scope="col">{t("availabilityV2.schedules.service")}</th>
                      {WEEKDAY_ORDER.map((d) => (
                        <th key={d} scope="col">
                          {format.formatCalendarDate(weekdayDate(d), { weekday: "short" })}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matrix.map((row) => (
                      <tr key={row.venueServiceId}>
                        <td>
                          <Text variant="body">{row.name}</Text>
                        </td>
                        {WEEKDAY_ORDER.map((d) => {
                          const cell = row.days[d] ?? null;
                          return (
                            <td key={d}>
                              <div className={styles.dayCell}>
                                {cell ? (
                                  <>
                                    <Text variant="caption">
                                      {toHHMM(cell.opensAt)}–{toHHMM(cell.closesAt)}
                                    </Text>
                                    {cell.rules?.bufferMinutes ? (
                                      <Text variant="caption" color="secondary">
                                        {t("availabilityHub.serviceFields.minutes", {
                                          minutes: cell.rules.bufferMinutes,
                                        })}
                                      </Text>
                                    ) : null}
                                    <div className={styles.rowActions}>
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() =>
                                          openCellEditor(
                                            activeSchedule.id,
                                            row.venueServiceId,
                                            row.name,
                                            d,
                                            cell
                                          )
                                        }
                                      >
                                        {t("availabilityV2.schedules.edit")}
                                      </Button>
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() =>
                                          removeCell(activeSchedule.id, row.venueServiceId, d)
                                        }
                                      >
                                        {t("availabilityV2.schedules.removeServiceDay")}
                                      </Button>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <Text variant="caption" color="secondary">
                                      {t("availabilityV2.schedules.closed")}
                                    </Text>
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      onClick={() =>
                                        openCellEditor(
                                          activeSchedule.id,
                                          row.venueServiceId,
                                          row.name,
                                          d,
                                          null
                                        )
                                      }
                                    >
                                      {t("availabilityV2.schedules.addServiceDay")}
                                    </Button>
                                  </>
                                )}
                              </div>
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

          <section className={styles.section}>
            <Heading level={2} size={5}>
              {t("availabilityV2.schedules.alternatesHeading")}
            </Heading>
            {alternates.length === 0 ? (
              <Text color="secondary">{t("availabilityV2.schedules.noAlternates")}</Text>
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
                          onClick={() => void handleDuplicate(alt)}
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
                          onClick={() => void handleDeleteAlternate(alt)}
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
          title={`${editingCell.serviceName} · ${format.formatCalendarDate(weekdayDate(editingCell.weekday), { weekday: "short" })}`}
          footer={
            <div className={styles.drawerFooter}>
              <Button variant="secondary" onClick={() => setEditingCell(null)}>
                {t("availabilityV2.common.cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={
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
            <div className={styles.formGrid}>
              <Input
                label={t("availabilityV2.schedules.opensAt")}
                value={editingCell.opensAt}
                onChange={(e) => setEditingCell({ ...editingCell, opensAt: e.target.value })}
              />
              <Input
                label={t("availabilityV2.schedules.lastSeating")}
                value={editingCell.lastSeatingAt}
                onChange={(e) => setEditingCell({ ...editingCell, lastSeatingAt: e.target.value })}
              />
              <Input
                label={t("availabilityV2.schedules.closesAt")}
                value={editingCell.closesAt}
                onChange={(e) => setEditingCell({ ...editingCell, closesAt: e.target.value })}
              />
              <Input
                label={t("availabilityV2.schedules.interval")}
                value={editingCell.interval}
                inputMode="numeric"
                onChange={(e) => setEditingCell({ ...editingCell, interval: e.target.value })}
              />
            </div>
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
              idScope={`v2-${editingCell.venueServiceId}-${editingCell.weekday}`}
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
              idScope={`v2-${editingCell.venueServiceId}-${editingCell.weekday}`}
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
          onClose={() => setFutureOpen(false)}
          title={t("availabilityV2.schedules.futureTitle")}
          footer={
            <div className={styles.drawerFooter}>
              <Button variant="secondary" onClick={() => setFutureOpen(false)}>
                {t("availabilityV2.common.cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={!futureName.trim() || !futureStart}
                onClick={() => void handleFutureTransition()}
              >
                {t("availabilityV2.schedules.futureConfirm")}
              </Button>
            </div>
          }
        >
          <Stack gap="md">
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
          onClose={() => setNewAltOpen(false)}
          title={t("availabilityV2.schedules.newAlternate")}
          footer={
            <div className={styles.drawerFooter}>
              <Button variant="secondary" onClick={() => setNewAltOpen(false)}>
                {t("availabilityV2.common.cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={!newAltName.trim()}
                onClick={() => void handleCreateAlternate()}
              >
                {t("availabilityV2.schedules.save")}
              </Button>
            </div>
          }
        >
          <Stack gap="md">
            <Input
              label={t("availabilityV2.schedules.futureName")}
              value={newAltName}
              onChange={(e) => setNewAltName(e.target.value)}
            />
          </Stack>
        </Drawer>
      )}
    </div>
  );
}

AvailabilitySchedulesPage.displayName = "AvailabilitySchedulesPage";
