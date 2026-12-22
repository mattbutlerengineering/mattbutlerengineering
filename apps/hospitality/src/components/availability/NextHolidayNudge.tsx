import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button, Text } from "@mattbutlerengineering/rialto";
import { addDays } from "@mbe/availability";
import type { AvailabilityConfigV2 } from "@mbe/types";
import { useHolidayDecisions } from "../../hooks/useHolidayDecisions.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { holidayStates, HOLIDAY_HORIZON_DAYS } from "./holiday-decisions.js";
import { useHolidayCountry } from "./use-holidays.js";
import { WEEK_CHANGES_DAYS } from "./week-changes-v2.js";
import styles from "./RegularWeekLine.module.css";

/** Near enough that a Manager who has not planned it should hear about it on the calendar. */
const NUDGE_DAYS = 30;

export interface NextHolidayNudgeProps {
  readonly venueId: string;
  readonly config: AvailabilityConfigV2;
  /** Today on the venue clock. */
  readonly today: string;
  /**
   * The current service date: yesterday after midnight while an overnight service is still open.
   * "Next 7 days" runs from the day after it, so the nudge starts where that week ends.
   */
  readonly serviceDate: string;
  /** Shows Special dates, where Upcoming holidays plans it. */
  readonly onPlan: () => void;
}

/**
 * Calendar, Managers: the next holiday past "Next 7 days" and within a month that nothing has
 * decided yet, with a way to Special dates. A closure, special hours, a rule this flow does not
 * own and an Open as usual all count as decided, for everyone: they come from the venue's own
 * data. The decisions are read through the query Special dates uses, so opening it next costs no
 * second request. While they load or fail it says nothing: it never nags about a holiday it
 * cannot yet know is decided.
 */
export function NextHolidayNudge(props: NextHolidayNudgeProps) {
  const { venueId, config, today, serviceDate, onPlan } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const country = useHolidayCountry();
  const decisions = useHolidayDecisions({
    venueId,
    from: today,
    to: addDays(today, HOLIDAY_HORIZON_DAYS),
  });
  const next = useMemo(() => {
    if (!country || !decisions.data) return undefined;
    // "Next 7 days" lists the week's undecided holidays: one holiday never shows on two lines.
    const weekEnd = addDays(serviceDate, WEEK_CHANGES_DAYS);
    const last = addDays(today, NUDGE_DAYS);
    return holidayStates(country, today, config, decisions.data).find(
      (h) => h.state.kind === "undecided" && h.date > weekEnd && h.date <= last
    );
  }, [country, today, serviceDate, config, decisions.data]);
  if (!next) return null;

  const name = t(`availabilitySpecial.holidays.name.${next.id}`);
  const date = format.formatCalendarDate(next.date, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return (
    <div className={styles.nudge}>
      <Text variant="caption" color="secondary">
        {t("availability.holidayNudge.line", { name, date })}
      </Text>
      <Button variant="ghost" size="sm" onClick={onPlan}>
        {t("availability.holidayNudge.plan")}
      </Button>
    </div>
  );
}
