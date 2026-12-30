import type { TFunction } from "i18next";
import {
  RESERVATION_TIME_UPGRADE_EXPIRED_REASONS,
  type TimeUpgradeChangeSummary,
} from "@mbe/types";

/** The stored code of an ended opt-in in words; a withdrawal's reason is already what someone typed. */
export function timeUpgradeReasonText(
  change: Pick<TimeUpgradeChangeSummary, "status" | "detailReason">,
  t: TFunction
): string | null {
  if (change.status !== "EXPIRED") return change.detailReason;
  const code = RESERVATION_TIME_UPGRADE_EXPIRED_REASONS.find((r) => r === change.detailReason);
  return code ? t(`timeUpgrades.expiredReasons.${code}`) : null;
}
