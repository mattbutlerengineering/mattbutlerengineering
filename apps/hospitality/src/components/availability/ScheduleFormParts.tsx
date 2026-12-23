import { useTranslation } from "react-i18next";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { weekdaySummary } from "./weekday-summary.js";

/** "Mon–Thu", "Wed and Sat–Sun", or "every day". */
export function useWeekdaySummary() {
  const { t } = useTranslation();
  const format = useVenueFormat();
  return (weekdays: readonly number[]) => weekdaySummary(weekdays, format, t);
}
