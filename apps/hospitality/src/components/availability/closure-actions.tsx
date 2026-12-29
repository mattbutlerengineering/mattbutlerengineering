import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@mattbutlerengineering/rialto";
import type { AvailabilityBlock, AvailabilityConfigV2State } from "@mbe/types";
import { useClosureSummaries, useRetryClosureRefunds } from "../../hooks/useClosures.js";
import { useIsManager } from "../../hooks/useIsManager.js";
import { useSectionNames } from "../../hooks/useSectionNames.js";
import { useVenue } from "../../contexts/VenueContext.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { EditClosureDialog } from "./EditClosureDialog.js";
import { ReopenClosureDialog } from "./ReopenClosureDialog.js";
import { closureKindOf, closureSubject } from "./rule-subjects.js";

export interface ClosureActionsInput {
  readonly venueId: string;
  readonly state: AvailabilityConfigV2State;
  readonly today: string;
  readonly onDone?: () => void;
}

export interface ClosureOpening {
  readonly onDone?: () => void;
  readonly onClose?: () => void;
}

export type ClosureAction = "reopen" | "edit";

type Step =
  (ClosureOpening & { readonly action: ClosureAction; readonly rule: AvailabilityBlock }) | null;

const isBoundedRange = (block: AvailabilityBlock): boolean =>
  (block.repeatWeekdays?.length ?? 0) === 0 &&
  block.endsOn != null &&
  block.endsOn > block.startsOn;

export function useClosureActions({ venueId, state, today, onDone }: ClosureActionsInput) {
  const { t } = useTranslation();
  const format = useVenueFormat();
  const { toast } = useToast();
  const [retryFailure, setRetryFailure] = useState<readonly string[]>([]);
  const timezone = useVenue().selectedVenue?.ianaTimezone ?? "";
  const isManager = useIsManager();
  const sectionNames = useSectionNames(venueId);
  const summaries = useClosureSummaries({ venueId });
  const retry = useRetryClosureRefunds();
  const [step, setStep] = useState<Step>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const blocks = state.config.availabilityBlocks.filter((b) => !b.deletedAt);

  const summaryOf = (ruleId: string) => summaries.data?.find((s) => s.ruleId === ruleId);
  const cancelledOf = (ruleId: string): number | null =>
    summaries.error || !summaries.data ? null : (summaryOf(ruleId)?.cancelled ?? 0);

  const open = (action: ClosureAction, rule: AvailabilityBlock, opening: ClosureOpening = {}) =>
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

  const close = () => {
    setStep(null);
    step?.onClose?.();
  };
  const shared = { venueId, state, timezone, today, onClose: close };

  const dialogOf = (current: NonNullable<Step>) => {
    const { rule } = current;
    const done = current.onDone ?? onDone;
    if (current.action === "edit") return <EditClosureDialog {...shared} rule={rule} />;
    return (
      <ReopenClosureDialog
        venueId={venueId}
        ruleId={rule.id}
        subject={closureSubject(rule, format, t)}
        closes={closureKindOf(rule, sectionNames)}
        cancelled={cancelledOf(rule.id)}
        notifiable={summaryOf(rule.id)?.upcomingCancelled ?? null}
        countFailed={summaries.error != null}
        subjectIsSpan={rule.endsOn !== rule.startsOn || (rule.repeatWeekdays?.length ?? 0) > 0}
        canPickDate={isManager && isBoundedRange(rule)}
        onRetryCount={() => void summaries.refetch()}
        rules={blocks}
        exceptions={state.config.dateExceptions}
        rule={rule}
        today={today}
        services={state.config.venueServices}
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
    retryFailure,
    clearRetryFailure: () => setRetryFailure([]),
  };
}
