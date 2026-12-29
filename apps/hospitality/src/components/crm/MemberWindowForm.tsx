import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Input, useToast } from "@mattbutlerengineering/rialto";
import {
  DEFAULT_MEMBER_WEEKLY_CAP,
  MEMBER_LEAD_DAYS_MAX,
  MEMBER_WEEKLY_CAP_MAX,
  MemberLeadDaysSchema,
  MemberWeeklyBookingCapSchema,
  type VenueSettings,
} from "@mbe/types";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { parseStrictNumber } from "../../utils/strict-number.js";
import styles from "./RegularsClubPanel.module.css";

interface MemberWindowFormProps {
  venueId: string;
  settings: VenueSettings | null | undefined;
}

/** `Number("")` is 0, a valid lead, so a blank field has to fail on its own. */
const toNumber = (value: string): number =>
  value.trim() === "" ? Number.NaN : parseStrictNumber(value);

/**
 * How many days early Regulars book, and how often (`Venue.settings.memberLeadDays` and
 * `memberWeeklyBookingCap`). Mount with `key={venueId}` so a draft never crosses venues.
 */
export function MemberWindowForm({ venueId, settings }: MemberWindowFormProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const update = useUpdateVenue();
  const [daysDraft, setDaysDraft] = useState<string | null>(null);
  const [capDraft, setCapDraft] = useState<string | null>(null);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const days = daysDraft ?? String(settings?.memberLeadDays ?? 0);
  const cap = capDraft ?? String(settings?.memberWeeklyBookingCap ?? DEFAULT_MEMBER_WEEKLY_CAP);
  const parsedDays = MemberLeadDaysSchema.safeParse(toNumber(days));
  const parsedCap = MemberWeeklyBookingCapSchema.safeParse(toNumber(cap));
  const daysError = submitAttempted && !parsedDays.success;
  const capError = submitAttempted && !parsedCap.success;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitAttempted(true);
    setFailure(null);
    if (!parsedDays.success || !parsedCap.success) return;
    try {
      await update.mutateAsync({
        venueId,
        data: {
          settingsPatch: {
            memberLeadDays: parsedDays.data,
            memberWeeklyBookingCap: parsedCap.data,
          },
        },
      });
      toast({ title: t("guests.regulars.windowSaved"), variant: "success" });
    } catch (err) {
      setFailure(describeApiError(err).detail);
    }
  };

  return (
    <form noValidate onSubmit={handleSubmit} className={styles.windowForm}>
      <Input
        type="number"
        inputMode="numeric"
        label={t("guests.regulars.daysEarly")}
        hint={
          daysError
            ? t("guests.regulars.daysEarlyError", { max: MEMBER_LEAD_DAYS_MAX })
            : t("guests.regulars.daysEarlyHint")
        }
        error={daysError}
        value={days}
        onChange={(e) => setDaysDraft(e.target.value)}
      />
      <Input
        type="number"
        inputMode="numeric"
        label={t("guests.regulars.weeklyCap")}
        hint={
          capError
            ? t("guests.regulars.weeklyCapError", { max: MEMBER_WEEKLY_CAP_MAX })
            : t("guests.regulars.weeklyCapHint")
        }
        error={capError}
        value={cap}
        onChange={(e) => setCapDraft(e.target.value)}
      />
      <Button type="submit" variant="secondary" disabled={update.isPending}>
        {t("guests.regulars.saveWindow")}
      </Button>
      {failure && (
        <Alert variant="error" title={t("alertTitle.saveFailed")} className={styles.windowError}>
          {failure}
        </Alert>
      )}
    </form>
  );
}
