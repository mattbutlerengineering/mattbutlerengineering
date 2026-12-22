import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigV2State } from "@mbe/types";
import { useApiClient } from "../../hooks/useApiClient.js";
import { useClearHolidayDecision, useSetHolidayDecision } from "../../hooks/useHolidayDecisions.js";
import { useSaveAvailabilityConfigV2 } from "../../hooks/useAvailabilityV2.js";
import { useRefreshAvailability } from "../../hooks/useRefreshAvailability.js";
import { conflictOf } from "./conflict-problem.js";
import type { DecidedHoliday } from "./holiday-decisions.js";

/** One date row handed to the closure or special-hours flow from the holiday panel. */
export interface PlannedDate {
  readonly date: string;
  readonly name?: string;
}

/** The three answers a holiday line offers. */
export type HolidayChoice = "closed" | "openAsUsual" | "specialHours";

/** A holiday with its name in the viewer's language and its date as a label ("Thu, Nov 26"). */
export interface NamedHoliday extends DecidedHoliday {
  readonly name: string;
  readonly dateLabel: string;
}

export interface HolidayLineStatus {
  readonly phase: "saving" | "failed";
  /** The choice being saved, or the one a Retry repeats. */
  readonly to: HolidayChoice;
}

/** What the closure sheet is told about one request from the panel. */
export interface HolidaySheetRequest {
  /** Runs once the sheet's rows are saved, not if it is cancelled. */
  readonly afterSaved?: () => Promise<void>;
  /** The sheet closed, saved or not: the lines are live again. */
  readonly onSettled: () => void;
}

/** What the panel's host opens for the chains that need a sheet or a dialog. */
export interface HolidayFlow {
  /** Close dates through the closure path. */
  readonly onClose: (
    rows: readonly PlannedDate[],
    title: string,
    request: HolidaySheetRequest
  ) => void;
  /** Special hours for one date, in the day editor. */
  readonly onSpecialHours: (row: PlannedDate, request: HolidaySheetRequest) => void;
  /** Reopen a closure; `then` runs once it is reopened, not if cancelled. */
  readonly onReopen: (ruleId: string, then: () => void) => void;
  /** The rule's own edit, for a date that already has special hours. */
  readonly onEditHours: (date: string) => void;
}

export interface UseHolidayDecisionOptions {
  readonly venueId: string;
  readonly state: AvailabilityConfigV2State;
  readonly flow: HolidayFlow;
  /** An Open as usual was saved: the line has left the list, so the panel keeps focus. */
  readonly onDecided: () => void;
}

const plannedOf = (h: NamedHoliday): PlannedDate => ({ date: h.date, name: h.name });

/**
 * One holiday's save, per date (architecture.md B2). Every chain is ordered so that a failure
 * part-way leaves the holiday undecided or outranked, never wrongly decided.
 */
export function useHolidayDecision(options: UseHolidayDecisionOptions) {
  const { venueId, state, flow, onDecided } = options;
  const { t } = useTranslation();
  const { toast } = useToast();
  const api = useApiClient();
  const set = useSetHolidayDecision();
  const clear = useClearHolidayDecision();
  const saveV2 = useSaveAvailabilityConfigV2();
  const refresh = useRefreshAvailability();
  const [statuses, setStatuses] = useState<ReadonlyMap<string, HolidayLineStatus>>(() => new Map());
  const setStatus = (date: string, status: HolidayLineStatus | null) =>
    setStatuses((prev) => {
      const next = new Map(prev);
      if (status === null) next.delete(date);
      else next.set(date, status);
      return next;
    });

  const removeException = async (exceptionId: string, version: number) => {
    await saveV2.mutateAsync({
      venueId,
      body: {
        expectedVersion: version,
        changes: { upsert: {}, remove: { dateExceptions: [exceptionId] } },
      },
    });
  };

  /** Runs `steps` as one save of `date`: saving, then settled or failed. Resolves true when saved. */
  const run = async (
    date: string,
    to: HolidayChoice,
    steps: () => Promise<void>
  ): Promise<boolean> => {
    setStatus(date, { phase: "saving", to });
    try {
      await steps();
      setStatus(date, null);
      return true;
    } catch (error) {
      if (conflictOf(error)?.code === "version-conflict") refresh();
      setStatus(date, { phase: "failed", to });
      return false;
    }
  };

  const openAsUsual = async (holiday: NamedHoliday): Promise<void> => {
    const { state: from } = holiday;
    const saved = await run(holiday.date, "openAsUsual", async () => {
      if (from.kind === "specialHours") await removeException(from.ruleId, state.version);
      await set.mutateAsync({ venueId, serviceDate: holiday.date, decision: "open_as_usual" });
    });
    if (!saved) return;
    onDecided();
    toast({
      title: t("availabilitySpecial.holidays.openAsUsualToast", { name: holiday.name }),
      ...(from.kind === "specialHours"
        ? {}
        : {
            action: {
              label: t("availability.undo.action"),
              onClick: () =>
                void clear.mutateAsync({ venueId, serviceDate: holiday.date }).catch(() => {
                  // The mark stays: the line still reads Open as usual, which is true.
                }),
            },
          }),
    });
  };

  const tidyAfter = (holiday: NamedHoliday) => async (): Promise<void> => {
    const { state: from } = holiday;
    if (from.kind === "openAsUsual") {
      await clear.mutateAsync({ venueId, serviceDate: holiday.date }).catch(() => undefined);
    }
    if (from.kind === "closed") flow.onReopen(from.ruleId, () => undefined);
    if (from.kind === "specialHours") {
      try {
        const fresh = await api.availability.getConfigV2(venueId);
        if (fresh.config.dateExceptions.some((e) => e.id === from.ruleId && !e.deletedAt)) {
          await api.availability.saveConfigV2(venueId, {
            expectedVersion: fresh.version,
            changes: { upsert: {}, remove: { dateExceptions: [from.ruleId] } },
          });
        }
      } catch {
        // The closure outranks the old hours; nothing is wrong on screen.
      }
    }
  };

  const decide = (holiday: NamedHoliday, to: HolidayChoice): void => {
    const { state: from } = holiday;
    if (to === from.kind) {
      if (to === "specialHours") flow.onEditHours(holiday.date);
      return;
    }
    if (to === "openAsUsual") {
      if (from.kind === "closed") {
        flow.onReopen(
          from.ruleId,
          () => void openAsUsual({ ...holiday, state: { kind: "undecided" } })
        );
      } else {
        void openAsUsual(holiday);
      }
      return;
    }
    const row = plannedOf(holiday);
    setStatus(holiday.date, { phase: "saving", to });
    const request: HolidaySheetRequest = {
      ...(from.kind === "undecided" ? {} : { afterSaved: tidyAfter(holiday) }),
      onSettled: () => setStatus(holiday.date, null),
    };
    if (to === "closed") {
      const names = `${holiday.name}, ${holiday.dateLabel}`;
      flow.onClose([row], t("availabilitySpecial.holidays.closedToast", { names }), request);
    } else {
      flow.onSpecialHours(row, request);
    }
  };

  const closeMany = (holidays: readonly NamedHoliday[], title: string): void => {
    for (const h of holidays) setStatus(h.date, { phase: "saving", to: "closed" });
    flow.onClose(
      holidays.map((h) => plannedOf(h)),
      title,
      { onSettled: () => holidays.forEach((h) => setStatus(h.date, null)) }
    );
  };

  const retry = (holiday: NamedHoliday): void => {
    const to = statuses.get(holiday.date)?.to;
    if (to) decide(holiday, to);
  };

  const busy = [...statuses.values()].some((s) => s.phase === "saving");
  return { statuses, busy, decide, closeMany, retry };
}
