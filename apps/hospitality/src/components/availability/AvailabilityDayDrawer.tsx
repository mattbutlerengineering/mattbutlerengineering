import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  Button,
  Drawer,
  Heading,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import type { Layer, ResolvedDay, ResolvedDaySummary } from "@mbe/availability";
import type { AvailabilityConfig, AvailabilityConfigState, DateRule, TeamRole } from "@mbe/types";
import { useVenueFormat, type VenueFormat } from "../../hooks/useVenueFormat.js";
import { useViewport } from "../../hooks/useViewport.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { AvailabilityDayEditor } from "./AvailabilityDayEditor.js";
import { useEditorOpen } from "./editor-open.js";
import { useHeldFor } from "./use-held-for.js";
import { useHoldFocus } from "./use-hold-focus.js";
import { useReloadHold } from "./use-reload-hold.js";
import { CopyDayAction } from "./CopyDayAction.js";
import { UseDayHoursAction } from "./UseDayHoursAction.js";
import { closedAllDay } from "./closed-all-day.js";
import { LayerRuleActions } from "./LayerRuleActions.js";
import { datedAssignmentOf } from "./ScheduleLayerActions.js";
import { ScheduleNudge } from "./ScheduleNudge.js";
import type { SeriesScope } from "./series-edit.js";
import { diffRemoval, removalChangeText } from "./removal-diff.js";
import { layerEffectText, layerLabelText } from "./layer-text.js";
import { isOnlinePauseRule } from "./rule-subjects.js";
import { useHolidayNames } from "./use-holidays.js";
import styles from "./AvailabilityDayDrawer.module.css";

/** What a Manager needs to change the day; without it the drawer is read-only. */
export interface DayEditing {
  readonly venueId: string;
  readonly state: AvailabilityConfigState;
  readonly timezone: string;
  /** Today on the venue clock. */
  readonly today: string;
  readonly onDirtyChange: (dirty: boolean) => void;
  /** The draft was saved or discarded; close without asking. */
  readonly onFinished: (saved: boolean) => void;
  /**
   * Set when the drawer was opened from the multi-select bar: the dates the edit applies to.
   * It replaces the scope choice ("Applies to 6 dates") and the editor writes exactly these.
   */
  readonly fixedDates?: readonly string[];
  /** Set when a range or repeating special-hours rule is edited (F-SER): the scope is already chosen. */
  readonly ruleScope?: { readonly ruleId: string; readonly mode: SeriesScope };
  /** Reload the config after a schedule save was refused as out of date. */
  readonly onStale?: () => void;
  /** "Close…" (F5): open the Close dialog for this date. */
  readonly onCloseDay?: (date: string) => void;
  /** "Edit" on a dated schedule's layer: open that schedule's editor (the Schedules tab's). */
  readonly onEditSchedule?: (scheduleId: string) => void;
  /**
   * With `fixedDates`: the picked dates do not all have the same hours, so the rows shown are
   * one date's and a save replaces the others' (said above the rows).
   */
  readonly hoursDiffer?: boolean;
  /** Open the editor on the date's rows as soon as the drawer shows, not on the read view. */
  readonly openEditor?: boolean;
}

export interface AvailabilityDayDrawerProps {
  /** The service date whose drawer is open; `null` closes it. */
  readonly date: string | null;
  /** The engine's resolution of that date, with its `explanation` layers. */
  readonly day: ResolvedDay | undefined;
  readonly isLoading: boolean;
  readonly error: string | null;
  /** `undefined` while the Team read is in flight. Only a Manager edits; a Host never sees a control. */
  readonly viewerRole: TeamRole | undefined;
  readonly editing?: DayEditing;
  /** The venue's date rules, so a closure or special hours shows its staff note (Hosts too). */
  readonly dateRules?: readonly DateRule[];
  /** Section names by id, so a section closure's layer reads "Bar closed" (ADR-032). */
  readonly sectionNames?: ReadonlyMap<string, string>;
  /** "Explain this day": open the date's per-time explanation. Hidden when not given. */
  readonly onExplain?: (date: string) => void;
  /** Retries the initial day read after it fails with no cached day to fall back to. */
  readonly onRetry?: () => void;
  readonly onClose: () => void;
}

type SeriesRuleScope = { readonly ruleId: string; readonly mode: SeriesScope };

const noop = () => undefined;
const RELOAD_OFFER_AFTER_MS = 2000;

function serviceNames(day: ResolvedDaySummary, locale: string): string {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(
    day.services.map((s) => s.name)
  );
}

/** What removing a layer would change, as one phrase: "reopens 10:00 PM – 11:00 PM". */
function removalText(day: ResolvedDay, layer: Layer, format: VenueFormat, t: TFunction): string {
  const changes = diffRemoval(day, layer.removalResult).map((c) => removalChangeText(c, t, format));
  return changes.length === 0
    ? t("availability.drawer.removalNone")
    : new Intl.ListFormat(format.locale, { type: "conjunction" }).format(changes);
}

function summaryText(day: ResolvedDay, weekday: string, locale: string, t: TFunction): string[] {
  if (day.services.length === 0) {
    return [
      day.explanation.length === 0
        ? t("availability.drawer.closedRegular", { weekday })
        : t("availability.drawer.summaryClosed"),
    ];
  }
  const changes = day.explanation.filter((layer) => layer.kind !== "schedule").length;
  return [
    t("availability.drawer.summaryOpen", { services: serviceNames(day, locale) }),
    ...(changes > 0 ? [t("availability.drawer.changes", { count: changes, weekday })] : []),
  ];
}

export function DayBody({
  day,
  date,
  dateRules,
  config,
  sectionNames,
  layerActions,
  alwaysShowStack = false,
}: {
  /** Explain this day lists the layers even when the regular week is the only one. */
  readonly alwaysShowStack?: boolean;
  readonly day: ResolvedDay;
  readonly date: string;
  readonly dateRules?: readonly DateRule[];
  /** With `layerActions`: a day under a dated schedule alone still shows its layer, to act on. */
  readonly config?: Pick<AvailabilityConfig, "assignments" | "schedules">;
  readonly sectionNames?: ReadonlyMap<string, string>;
  /** Remove / Edit beside a layer that stands for a saved rule; a Host and a past date get none. */
  readonly layerActions?: (layer: Layer) => ReactNode;
}) {
  const { t } = useTranslation();
  const format = useVenueFormat();
  const weekday = format.formatCalendarDate(date, { weekday: "long" });
  // The stack appears once a second layer exists; the regular week alone is just the summary.
  // A Manager's day under one dated schedule shows it too: Remove and Edit have nowhere else to be.
  const [only] = day.explanation;
  const showStack =
    alwaysShowStack ||
    day.explanation.length >= 2 ||
    (layerActions !== undefined &&
      config !== undefined &&
      only !== undefined &&
      datedAssignmentOf(config, only) !== undefined);
  // A rule's note for staff ("Smith wedding"): why the day is the way it is, for whoever opens it.
  const isPauseLayer = (layer: Layer) => {
    const rule = dateRules?.find((r) => r.id === layer.id);
    return layer.kind === "closure" && rule !== undefined && isOnlinePauseRule(rule);
  };
  const noteOf = (layer: Layer) => dateRules?.find((rule) => rule.id === layer.id)?.staffNote;

  return (
    <Stack gap="md">
      <Stack gap="xs">
        {summaryText(day, weekday, format.locale, t).map((sentence) => (
          <Text key={sentence} variant="body" color="primary">
            {sentence}
          </Text>
        ))}
        {/* What guests are told about this day, in the words the Manager wrote. */}
        {day.guestMessage && (
          <Text variant="caption" color="secondary">
            {t("availability.drawer.guestMessage", { message: day.guestMessage })}
          </Text>
        )}
      </Stack>
      {showStack && (
        <section aria-labelledby="why-this-day">
          <Heading level={3} size={4} id="why-this-day">
            {t("availability.drawer.whyTitle")}
          </Heading>
          <ol className={styles.layers}>
            {day.explanation.map((layer) => (
              <li key={layer.id} className={styles.layer} data-testid="day-layer">
                <Text as="span" variant="body" color="primary" data-layer-label>
                  {layerLabelText(layer, t, format, sectionNames, isPauseLayer(layer))}
                </Text>
                <Text as="span" variant="caption" color="secondary">
                  {layerEffectText(layer, t, format)}
                </Text>
                {/* The regular week is the floor every other layer sits on: nothing done on a
                    date removes it, so "If removed" would describe an action that does not exist. */}
                {!layer.regularWeek && (
                  <Text as="span" variant="caption" color="secondary">
                    {t("availability.drawer.ifRemoved", {
                      result: removalText(day, layer, format, t),
                    })}
                  </Text>
                )}
                {noteOf(layer) && (
                  <Text as="span" variant="caption" color="secondary">
                    {t("availability.drawer.staffNote", { note: noteOf(layer) })}
                  </Text>
                )}
                {layerActions?.(layer)}
              </li>
            ))}
          </ol>
        </section>
      )}
    </Stack>
  );
}

/**
 * Day drawer (S3, F-HOST): the plain summary and "Why this day", rendered from the engine's
 * `explanation`. A Manager also gets the editor (`editing`); a Host gets neither a scope
 * select nor an editor, and is pointed at the Tonight panel instead of being shown disabled
 * controls.
 */
export function AvailabilityDayDrawer(props: AvailabilityDayDrawerProps) {
  const viewport = useViewport();
  const { date, day, isLoading, error, viewerRole, editing, dateRules, onRetry, onClose } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();

  // Several picked dates: the first date's summary, Close… and Copy would describe or act on one.
  const picked = editing?.fixedDates && editing.fixedDates.length > 1 ? editing.fixedDates : null;
  // A holiday's name under the date ("Thanksgiving"), as the calendar cell shows it.
  const holidays = useHolidayNames(useMemo(() => (date ? [date] : []), [date]));
  const holiday = date && !picked ? holidays.get(date) : undefined;
  // Any open editor, even one with no change yet, has pinned the version it will save against.
  const editorOpen = useEditorOpen();
  // Past the Manager's own save, the config on hand is behind it: a draft made on it would conflict.
  const { behind, reloadDue } = useReloadHold(editing?.venueId, editing?.state.version);
  const waiting = editorOpen || behind;
  const reasonId = useId();
  const reason = editorOpen
    ? picked
      ? null
      : t("availability.drawer.finishDraftFirst")
    : behind
      ? t("availability.drawer.waitForReload")
      : null;
  // A normal reload ends within this; only one that has not is worth a button of its own.
  const offerReload = useHeldFor(reloadDue, RELOAD_OFFER_AFTER_MS);

  // A date before the venue's today is history: its hours are shown, and nothing writes to them.
  const past = editing !== undefined && date !== null && !picked && date < editing.today;

  const { editorRef, bannerRef, reloadRef, track } = useHoldFocus(
    error ? "banner" : offerReload ? "reload" : null
  );

  // "Edit" on a layer: the scope the Manager chose first (F-SER), and the editor takes focus.
  const [chosen, setChosen] = useState<{ date: string; scope: SeriesRuleScope } | null>(null);
  // The choice belongs to one opening of one date: once the drawer closes or moves on, drop it, so
  // reopening that date cannot re-apply "All dates" to a later, unrelated edit.
  if (chosen !== null && chosen.date !== date) setChosen(null);
  // The date whose editor a layer's Edit asked to open; like `chosen`, it belongs to one date.
  const [opening, setOpening] = useState<{ date: string; request: number } | null>(() =>
    editing?.openEditor && date !== null ? { date, request: 1 } : null
  );
  if (opening !== null && opening.date !== date) setOpening(null);
  const openRequest = opening?.date === date ? opening.request : 0;
  const ruleScope = (chosen?.date === date ? chosen.scope : undefined) ?? editing?.ruleScope;
  const editHours = (scope?: SeriesRuleScope) => {
    setChosen(date !== null && scope ? { date, scope } : null);
    if (date !== null) setOpening({ date, request: (opening?.request ?? 0) + 1 });
  };
  useEffect(() => {
    if (openRequest === 0) return;
    // After the scope dialog's own restore frame, which would otherwise take focus back.
    const frame = requestAnimationFrame(() => {
      const editor = editorRef.current;
      (
        editor?.querySelector<HTMLElement>("fieldset input") ?? editor?.querySelector("button")
      )?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [openRequest, editorRef]);

  let body;
  if (date === null) {
    body = null;
  } else if (error && !day) {
    body = (
      <ErrorRetryBanner
        title={t("availability.drawer.loadError")}
        error={error}
        onRetry={onRetry}
      />
    );
  } else if (isLoading || !day) {
    body = (
      <SkeletonGroup>
        <Skeleton variant="text" width="100%" height={96} />
      </SkeletonGroup>
    );
  } else {
    body = (
      <>
        {/* A failed refresh must not unmount an open draft; the error sits above it. */}
        {error && (
          <div ref={bannerRef} {...track}>
            <ErrorRetryBanner
              title={t("availability.drawer.refreshError")}
              error={error}
              onRetry={editing?.onStale}
            />
          </div>
        )}
        {!picked && (
          <DayBody
            day={day}
            date={date}
            dateRules={dateRules ?? editing?.state.config.dateRules}
            config={editing?.state.config}
            sectionNames={props.sectionNames}
            layerActions={
              viewerRole === "manager" && editing && date >= editing.today
                ? (layer) => (
                    <LayerRuleActions
                      layer={layer}
                      date={date}
                      day={day}
                      venueId={editing.venueId}
                      state={editing.state}
                      timezone={editing.timezone}
                      today={editing.today}
                      waiting={waiting}
                      reasonId={reasonId}
                      onFinished={() => editing.onFinished(true)}
                      onEditHours={editHours}
                      onEditSchedule={editing.onEditSchedule}
                    />
                  )
                : undefined
            }
          />
        )}
        {!picked && props.onExplain && (
          <div className={styles.dayActions}>
            <Button variant="secondary" onClick={() => props.onExplain?.(date)}>
              {t("availabilityExplain.open")}
            </Button>
          </div>
        )}
        {picked && editing?.hoursDiffer && (
          <Text variant="body" color="primary">
            {t("availability.drawer.hoursDiffer", {
              date: format.formatCalendarDate(date, {
                weekday: "long",
                month: "long",
                day: "numeric",
              }),
            })}
          </Text>
        )}
        {viewerRole === "manager" && editing && (
          <div ref={editorRef}>
            <AvailabilityDayEditor
              held={behind}
              heldReasonId={reasonId}
              // A new date, or a new pick for the same date, is a new draft.
              key={`${date}|${editing.fixedDates?.join(",") ?? ""}|${ruleScope?.ruleId ?? ""}|${ruleScope?.mode ?? ""}`}
              venueId={editing.venueId}
              state={editing.state}
              timezone={editing.timezone}
              today={editing.today}
              onDirtyChange={editing.onDirtyChange}
              onFinished={editing.onFinished}
              fixedDates={editing.fixedDates}
              ruleScope={ruleScope}
              readOnly={past}
              openRequest={openRequest}
              onStale={editing.onStale}
              date={date}
              day={day}
              onCancel={onClose}
            />
          </div>
        )}
        {/* The day's other actions, one row of equals under its hours: none outweighs Edit. */}
        {viewerRole === "manager" && editing && !picked && !past && (
          <div className={styles.dayActions}>
            {/* Nothing to close on a day already shut or over; the toolbar's Close… still reaches
                ranges that start on one. */}
            {editing.onCloseDay && date >= editing.today && day.services.length > 0 && (
              <Button variant="secondary" onClick={() => editing.onCloseDay?.(date)}>
                {t("availability.close.open")}
              </Button>
            )}
            {date >= editing.today && (
              <UseDayHoursAction
                waiting={waiting}
                reasonId={reasonId}
                venueId={editing.venueId}
                state={editing.state}
                timezone={editing.timezone}
                date={date}
                closedReason={closedAllDay(day) ? t("availability.drawer.useBlockedClosed") : null}
                onFinished={() => editing.onFinished(true)}
              />
            )}
            <CopyDayAction
              waiting={waiting}
              reasonId={reasonId}
              timezone={editing.timezone}
              today={editing.today}
              venueId={editing.venueId}
              state={editing.state}
              date={date}
              day={day}
              onStale={editing.onStale ?? noop}
            />
          </div>
        )}
        {viewerRole === "manager" && editing && !picked && !past && (
          <ScheduleNudge
            waiting={waiting}
            reasonId={reasonId}
            venueId={editing.venueId}
            state={editing.state}
            date={date}
            day={day}
          />
        )}
        {/* Below Copy and the nudge, so what a reload brings and takes away never moves a control
            under a pointer. */}
        {viewerRole === "manager" && editing && (
          // Always mounted, so the reason is announced when it appears.
          <div aria-live="polite">
            {reason && (
              <Text id={reasonId} variant="caption" color="secondary">
                {reason}
              </Text>
            )}
          </div>
        )}
        {/* Beside a failure the banner's Retry is the way out; otherwise this is, so a read older
            than the save (which nothing else would refresh) cannot lock Edit. */}
        {viewerRole === "manager" && offerReload && !error && editing?.onStale && (
          <div ref={reloadRef} {...track}>
            <Button variant="ghost" size="sm" onClick={() => editing.onStale?.()}>
              {t("availability.drawer.reloadHours")}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <Drawer
      open={date !== null}
      onClose={onClose}
      size={viewport === "phone" ? "full" : "default"}
      title={
        date === null
          ? undefined
          : picked
            ? t("availability.selection.count", { count: picked.length })
            : format.formatCalendarDate(date, { weekday: "long", month: "long", day: "numeric" })
      }
      description={holiday}
    >
      <Stack gap="md">
        {body}
        {viewerRole === "host" && (
          <Text variant="caption" color="secondary">
            {t("availability.hostNote")}
          </Text>
        )}
      </Stack>
    </Drawer>
  );
}
