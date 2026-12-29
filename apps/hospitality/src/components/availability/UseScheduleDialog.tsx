import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Dialog, Select, Stack } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigV2State, DateException } from "@mbe/types";
import { useAvailabilityUndo } from "../../hooks/useAvailabilityUndo.js";
import { useSaveAvailabilityConfigV2 } from "../../hooks/useAvailabilityV2.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { scheduleNameText } from "./day-summary.js";
import styles from "./ScheduleFormParts.module.css";

export interface UseScheduleDialogProps {
  readonly open: boolean;
  readonly venueId: string;
  readonly state: AvailabilityConfigV2State;
  readonly timezone: string;
  readonly dates: readonly string[];
  readonly onClose: () => void;
  /** The change was saved; the caller drops the selection. */
  readonly onFinished: () => void;
}

/**
 * Assigns a V2 `WeeklySchedule` to each selected date via `use_schedule` `DateException`s.
 */
export function UseScheduleDialog(props: UseScheduleDialogProps) {
  const { open, venueId, state, dates, onClose, onFinished } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const offerUndo = useAvailabilityUndo();
  const saveV2 = useSaveAvailabilityConfigV2();
  const schedules = useMemo(
    () => state.config.weeklySchedules.filter((s) => !s.archivedAt),
    [state.config.weeklySchedules]
  );
  const [chosenSchedule, setChosenSchedule] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const scheduleId = chosenSchedule ?? schedules[0]?.id ?? null;

  const oneDate = dates.length === 1 && dates[0] ? dates[0] : null;
  const title = oneDate
    ? t("availability.selection.use.titleScheduleOne", {
        date: format.formatCalendarDate(oneDate, {
          weekday: "long",
          month: "long",
          day: "numeric",
        }),
      })
    : t("availability.selection.use.titleSchedule");

  // Once the save has started, leaving would hide that it still applies, or that it failed.
  const savingNow = saveV2.isPending || undefined;
  const close = () => {
    if (savingNow) return;
    setFailure(null);
    onClose();
  };

  const submit = async () => {
    if (!scheduleId || dates.length === 0 || submittingRef.current) return;
    submittingRef.current = true;
    setFailure(null);
    const picked = new Set(dates);
    const replacedIds = state.config.dateExceptions
      .filter((ex) => !ex.deletedAt && ex.startsOn === ex.endsOn && picked.has(ex.startsOn))
      .map((ex) => ex.id);
    const upserts: DateException[] = dates.map((date) => ({
      id: crypto.randomUUID(),
      kind: "use_schedule",
      startsOn: date,
      endsOn: date,
      scheduleId,
      source: "manual",
    }));
    try {
      const saved = await saveV2.mutateAsync({
        venueId,
        body: {
          expectedVersion: state.version,
          changes: {
            upsert: { dateExceptions: upserts },
            remove: replacedIds.length > 0 ? { dateExceptions: replacedIds } : {},
          },
        },
      });
      offerUndo({
        venueId,
        saved,
        title: t("availability.selection.use.saved", { count: dates.length }),
      });
      onFinished();
    } catch (error) {
      setFailure(describeApiError(error, t).detail);
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      footer={
        <div className={styles.footer}>
          <Button variant="secondary" aria-disabled={savingNow} onClick={close}>
            {t("availability.selection.use.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!scheduleId}
            isLoading={saveV2.isPending}
            onClick={() => void submit()}
          >
            {t("availability.selection.use.save", { count: dates.length })}
          </Button>
        </div>
      }
    >
      <Stack gap="md">
        {failure && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {failure}
          </Alert>
        )}
        <Select
          label={t("availability.selection.use.schedule")}
          options={schedules.map((s) => ({ value: s.id, label: scheduleNameText(s.name, t) }))}
          value={scheduleId ?? ""}
          onChange={setChosenSchedule}
        />
      </Stack>
    </Dialog>
  );
}
