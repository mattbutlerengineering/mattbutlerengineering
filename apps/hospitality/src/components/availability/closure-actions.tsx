import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState, DateRule } from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import { useAvailabilityUndo } from "../../hooks/useAvailabilityUndo.js";
import { useClosureSummaries, useRetryClosureRefunds } from "../../hooks/useClosures.js";
import { useIsManager } from "../../hooks/useIsManager.js";
import { useRefreshAvailability } from "../../hooks/useRefreshAvailability.js";
import { useSectionNames } from "../../hooks/useSectionNames.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { CloseDialog } from "./CloseDialog.js";
import { EditClosureDialog } from "./EditClosureDialog.js";
import { ReopenClosureDialog } from "./ReopenClosureDialog.js";
import { closureKindOf, closureSubject, DATE_FORMAT } from "./rule-subjects.js";
import { restoreDate } from "./series-edit.js";
import { SeriesEditDialog } from "./SeriesEditDialog.js";
import type { SpecialDateRule } from "./special-dates.js";
import { useScheduleSave } from "./use-schedule-save.js";

export interface ClosureActionsInput {
  readonly venueId: string;
  /** The loaded config: the dialogs read its rules, and saves are made against its version. */
  readonly state: AvailabilityConfigState;
  /** Today on the venue clock. */
  readonly today: string;
  /** A reopen or a series edit was saved. */
  readonly onDone?: () => void;
}

export interface ClosureOpening {
  /** The date Edit dates… asks about first. */
  readonly initialDate?: string;
  /** Replaces `onDone` for this one opening. */
  readonly onDone?: () => void;
  /** The dialog was shut, saved or not. */
  readonly onClose?: () => void;
}

/** `reopen` also resumes a pause; `series` is Edit dates… on a repeating closure. */
export type ClosureAction = "reopen" | "edit" | "series";

type Step =
  | (ClosureOpening & { readonly action: ClosureAction; readonly rule: SpecialDateRule })
  | { readonly action: "editDate"; readonly series: DateRule; readonly date: string }
  | null;

/** Only a Manager can reopen one date, and only a bounded range can give a date back. */
const isBoundedRange = (rule: DateRule): boolean =>
  rule.repeat == null && rule.endsOn != null && rule.endsOn > rule.startsOn;

/**
 * What can be done to a saved closure, wherever it is listed: reopen (or resume), edit, retry its
 * refunds, restore a skipped date. The host keeps its buttons and renders `dialogs`; a refused
 * restore is on `rowSave`, which the host shows above its list.
 */
export function useClosureActions({ venueId, state, today, onDone }: ClosureActionsInput) {
  const { t } = useTranslation();
  const format = useVenueFormat();
  const { toast } = useToast();
  // A refused refund retry joins the row failures the hosts show above their list (ADR-057).
  const [retryFailure, setRetryFailure] = useState<readonly string[]>([]);
  const timezone = useVenue().selectedVenue?.ianaTimezone ?? "";
  const isManager = useIsManager();
  const sectionNames = useSectionNames(venueId);
  const summaries = useClosureSummaries({ venueId });
  const retry = useRetryClosureRefunds();
  const refresh = useRefreshAvailability();
  const offerUndo = useAvailabilityUndo();
  const rowSave = useScheduleSave("availabilitySpecial.rowStranded");
  const [step, setStep] = useState<Step>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const rules = state.config.dateRules;

  const summaryOf = (ruleId: string) => summaries.data?.find((s) => s.ruleId === ruleId);
  /**
   * Guests the closure cancelled. `null` when the counts failed to load (a refetch that fails
   * leaves stale data, so the error wins) or are missing: a closure with no summary row cancelled
   * no one, but a failed read says nothing about it.
   */
  const cancelledOf = (ruleId: string): number | null =>
    summaries.error || !summaries.data ? null : (summaryOf(ruleId)?.cancelled ?? 0);

  const open = (action: ClosureAction, rule: SpecialDateRule, opening: ClosureOpening = {}) =>
    setStep({ ...opening, action, rule });

  const retryRefunds = async (ruleId: string) => {
    setRetryingId(ruleId);
    setRetryFailure([]);
    try {
      const { enqueued } = await retry.mutateAsync({ venueId, ruleId });
      toast({ title: t("availabilitySpecial.retried", { count: enqueued }), variant: "success" });
    } catch (error) {
      setRetryFailure([t("availabilitySpecial.retryError"), describeApiError(error).detail]);
    } finally {
      setRetryingId(null);
    }
  };

  // Restoring re-closes the date, so the server's stranded-bookings check guards it.
  const restoreSkip = async (skipId: string) => {
    const skip = rules.find((r) => r.id === skipId);
    if (!skip) return;
    const saved = await rowSave.save(venueId, state, restoreDate(skip), "keep");
    if (!saved) return;
    const date = format.formatCalendarDate(skip.startsOn, DATE_FORMAT);
    offerUndo({ venueId, saved, title: t("availabilitySpecial.series.restoredToast", { date }) });
  };

  const close = () => {
    setStep(null);
    if (step && step.action !== "editDate") step.onClose?.();
  };
  const shared = { venueId, state, timezone, today, onClose: close };

  const dialogOf = (current: NonNullable<Step>) => {
    if (current.action === "editDate") {
      return <CloseDialog {...shared} initialDate={current.date} series={current.series} />;
    }
    const { rule } = current;
    const done = current.onDone ?? onDone;
    if (current.action === "edit") return <EditClosureDialog {...shared} rule={rule} />;
    if (current.action === "series") {
      return (
        <SeriesEditDialog
          {...shared}
          series={rule}
          initialDate={current.initialDate}
          onStale={refresh}
          onSaved={done}
          onEditDate={(series, date) => setStep({ action: "editDate", series, date })}
        />
      );
    }
    return (
      <ReopenClosureDialog
        venueId={venueId}
        ruleId={rule.id}
        subject={closureSubject(rule, format, t)}
        closes={closureKindOf(rule, sectionNames)}
        cancelled={cancelledOf(rule.id)}
        notifiable={summaryOf(rule.id)?.upcomingCancelled ?? null}
        countFailed={summaries.error != null}
        subjectIsSpan={rule.endsOn !== rule.startsOn || rule.repeat != null}
        canPickDate={isManager && isBoundedRange(rule)}
        onRetryCount={() => void summaries.refetch()}
        rules={rules}
        rule={rule}
        today={today}
        services={state.config.venueServices}
        editedDates={rules.filter((r) => r.seriesId === rule.id).length}
        isSeriesEdit={rule.seriesId != null && rules.some((r) => r.id === rule.seriesId)}
        onDone={done}
        onClose={close}
      />
    );
  };

  return {
    open,
    dialogs: step && dialogOf(step),
    cancelledOf,
    retryRefunds,
    retryingId,
    restoreSkip,
    rowSave: {
      ...rowSave,
      failure: [...retryFailure, ...rowSave.failure],
      clearFailure: () => {
        setRetryFailure([]);
        rowSave.clearFailure();
      },
    },
  };
}
