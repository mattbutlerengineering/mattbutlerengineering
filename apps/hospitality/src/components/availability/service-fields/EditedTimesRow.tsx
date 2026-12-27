import { useTranslation } from "react-i18next";
import { Text } from "@mattbutlerengineering/rialto";
import { minutesOf, toClock, type LinkedTimes, type ServiceMinutes } from "./service-times.js";
import { TimesRow, type TimeProblems } from "./TimesRow.js";

/** Stored hours as the time fields hold them; last seating stays where the Manager put it. */
export function editedTimesOf(hours: ServiceMinutes): LinkedTimes {
  return {
    opens: toClock(hours.opensAt),
    lastSeating: toClock(hours.lastSeatingAt),
    closes: toClock(hours.closesAt),
    lastSeatingLinked: false,
  };
}

/** The hours the fields say, or `null` while a time is missing or last seating follows the close. */
export function editedHoursOf(times: LinkedTimes): ServiceMinutes | null {
  const minutes = minutesOf(times);
  return minutes && minutes.lastSeatingAt <= minutes.closesAt ? minutes : null;
}

export interface EditedTimesRowProps {
  readonly times: LinkedTimes;
  readonly onChange: (next: LinkedTimes) => void;
  /** Prefix of the three field ids; unique per row on the page. */
  readonly idScope: string;
  /** The one date these hours are for, when there is one. */
  readonly date?: string;
}

/** {@link TimesRow} for saved hours being edited: it says itself why they can't be saved. */
export function EditedTimesRow({ times, onChange, idScope, date }: EditedTimesRowProps) {
  const { t } = useTranslation();
  const said = (issue: "time_required" | "last_seating_after_close") => (
    <Text variant="caption" color="error" role="alert">
      {t(`availability.quickSetup.issues.${issue}`)}
    </Text>
  );
  const problems: TimeProblems = {
    ...(times.opens === null ? { opens: said("time_required") } : {}),
    ...(times.closes === null ? { closes: said("time_required") } : {}),
    ...(times.lastSeating === null
      ? { lastSeating: said("time_required") }
      : minutesOf(times) !== null && editedHoursOf(times) === null
        ? { lastSeating: said("last_seating_after_close") }
        : {}),
  };
  return (
    <TimesRow times={times} onChange={onChange} idScope={idScope} problems={problems} date={date} />
  );
}
