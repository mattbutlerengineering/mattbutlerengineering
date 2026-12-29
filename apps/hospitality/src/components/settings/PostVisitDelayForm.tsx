import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button, Input, Stack } from "@mattbutlerengineering/rialto";
import {
  POST_VISIT_DELAY_HOURS_DEFAULT,
  POST_VISIT_DELAY_HOURS_MAX,
  POST_VISIT_DELAY_HOURS_MIN,
  PostVisitDelayHoursSchema,
} from "@mbe/types";
import { parseStrictNumber } from "../../utils/strict-number.js";

interface PostVisitDelayFormProps {
  storedHours: number | null | undefined;
  disabled: boolean;
  onSave: (hours: number) => void;
}

/**
 * Delay field for `Venue.settings.postVisitDelayHours`. Saves on submit, and
 * validates here because a clamping control would silently change the value.
 * Mount with `key={venueId}` so a draft never carries over to another venue.
 */
export function PostVisitDelayForm({ storedHours, disabled, onSave }: PostVisitDelayFormProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [isInvalid, setIsInvalid] = useState(false);
  const value = draft ?? String(storedHours ?? POST_VISIT_DELAY_HOURS_DEFAULT);
  const range = { min: POST_VISIT_DELAY_HOURS_MIN, max: POST_VISIT_DELAY_HOURS_MAX };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    // `Number("")` is 0, which is below the minimum, so a blank field is rejected too.
    const parsed = PostVisitDelayHoursSchema.safeParse(parseStrictNumber(value));
    setIsInvalid(!parsed.success);
    if (parsed.success) onSave(parsed.data);
  };

  return (
    <form onSubmit={handleSubmit} noValidate>
      <Stack gap="sm">
        <Input
          type="number"
          inputMode="numeric"
          label={t("settings.guestEmails.postVisitDelayLabel")}
          hint={
            isInvalid
              ? t("settings.guestEmails.postVisitDelayError", range)
              : t("settings.guestEmails.postVisitDelayHint", range)
          }
          error={isInvalid}
          min={range.min}
          max={range.max}
          value={value}
          onChange={(event) => {
            setDraft(event.target.value);
            setIsInvalid(false);
          }}
          disabled={disabled}
        />
        <Stack direction="row" justify="end">
          <Button type="submit" variant="secondary" disabled={disabled}>
            {t("settings.guestEmails.postVisitDelaySave")}
          </Button>
        </Stack>
      </Stack>
    </form>
  );
}
