import { useTranslation } from "react-i18next";
import { Button, Input, Text } from "@mattbutlerengineering/rialto";
import type { StaffCheckResult } from "../../hooks/useStaffBookingCheck.js";
import styles from "./NewReservationDialog.module.css";

interface StaffCheckNoticeProps {
  check: StaffCheckResult;
  reason: string;
  onReasonChange: (reason: string) => void;
  disabled?: boolean;
  /** Hard refusal about the time (closure, paused booking, outside service): move to the time field. */
  onPickAnotherTime: () => void;
  /** Hard refusal about the table (blocked, unavailable, clash): move to the table picker. */
  onPickAnotherTable: () => void;
}

const TABLE_REASONS: ReadonlySet<string> = new Set([
  "table_blocked",
  "table_unavailable",
  "conflict",
]);

/** What the live check says under the time field: progress, a soft-limit reason prompt, a hard block, or the fallback note. */
export function StaffCheckNotice({
  check,
  reason,
  onReasonChange,
  disabled,
  onPickAnotherTime,
  onPickAnotherTable,
}: StaffCheckNoticeProps) {
  const { t } = useTranslation();
  const { phase, verdict } = check;

  if (phase === "checking") {
    return (
      <Text color="secondary" role="status">
        {t("newReservation.check.checking")}
      </Text>
    );
  }
  if (phase === "failed") {
    return (
      <Text color="secondary" role="status">
        {t("newReservation.check.failed")}
      </Text>
    );
  }
  if (verdict?.kind === "hard") {
    const isTableReason = TABLE_REASONS.has(verdict.reason);
    return (
      <div role="alert" className={styles.errorBanner}>
        {t("newReservation.check.hardHeading", {
          message: verdict.guestMessage ?? t(`newReservation.check.reason.${verdict.reason}`),
        })}
        <div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={disabled}
            onClick={isTableReason ? onPickAnotherTable : onPickAnotherTime}
          >
            {isTableReason
              ? t("newReservation.check.pickAnotherTable")
              : t("newReservation.check.pickAnotherTime")}
          </Button>
        </div>
      </div>
    );
  }
  if (verdict?.kind === "soft") {
    const limits = verdict.limits.map((l) => t(`newReservation.check.limit.${l}`)).join(", ");
    return (
      <div className={styles.softNotice}>
        <Text role="status">
          {t("newReservation.check.softHeading", { count: verdict.limits.length, limits })}
        </Text>
        <Input
          label={t("newReservation.check.reasonLabel")}
          placeholder={t("newReservation.check.reasonPlaceholder")}
          value={reason}
          onChange={(e) => onReasonChange(e.target.value)}
          disabled={disabled}
        />
      </div>
    );
  }
  return null;
}
