import { useTranslation } from "react-i18next";
import { Button } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useClosureActions, type ClosureAction } from "./closure-actions.js";
import { isEditableClosure } from "./close-draft.js";
import { skipInitialFocus, waitingProps } from "./draft-wait.js";
import { DATE_FORMAT } from "./rule-subjects.js";
import { isSeries } from "./series-edit.js";
import type { SpecialDateRule } from "./special-dates.js";

export interface ClosureLayerActionsProps {
  readonly rule: SpecialDateRule;
  readonly date: string;
  readonly venueId: string;
  readonly state: AvailabilityConfigState;
  readonly today: string;
  readonly waiting: boolean;
  readonly reasonId: string;
  readonly onFinished: () => void;
}

/**
 * Remove (reopen), Edit on a one-date or range closure and, on a repeating closure, Edit dates… for
 * the closure behind a layer, opened on this date.
 */
export function ClosureLayerActions(props: ClosureLayerActionsProps) {
  const { rule, date, venueId, state, today, waiting, reasonId, onFinished } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const actions = useClosureActions({ venueId, state, today, onDone: onFinished });
  const label = format.formatCalendarDate(date, DATE_FORMAT);
  const button = (action: ClosureAction, text: string, ariaLabel: string) => (
    <Button
      variant="ghost"
      size="sm"
      {...skipInitialFocus}
      {...waitingProps(waiting, reasonId)}
      aria-label={ariaLabel}
      onClick={() => {
        if (!waiting) actions.open(action, rule, { initialDate: date });
      }}
    >
      {text}
    </Button>
  );

  return (
    <>
      {isSeries(rule) &&
        button(
          "series",
          t("availabilitySpecial.series.editDates"),
          t("availabilitySpecial.series.editDatesFor", { date: label })
        )}
      {isEditableClosure(rule) &&
        button(
          "edit",
          t("availabilitySpecial.editClosure"),
          t("availabilitySpecial.editClosureFor", { date: label })
        )}
      {button(
        "reopen",
        t("availabilitySpecial.remove"),
        t("availabilitySpecial.removeClosureFor", { date: label })
      )}
      {actions.dialogs}
    </>
  );
}
