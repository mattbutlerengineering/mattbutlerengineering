import { useTranslation } from "react-i18next";
import { MAX_BUFFER_MINUTES } from "@mbe/types";
import { Input, Select } from "@mattbutlerengineering/rialto";
import type { ServicePacing } from "./quick-setup-draft.js";
import styles from "./QuickSetupForm.module.css";

/** The windows a cap can count covers over; a stored one that is not here is still shown. */
const PACING_WINDOWS = [15, 30, 60, 90, 120] as const;
const DEFAULT_WINDOW = 30;

export interface ServicePacingFieldsProps {
  readonly pacing: ServicePacing | undefined;
  readonly onChange: (next: ServicePacing | undefined) => void;
  /** Minutes a table stays empty after a booking of this service ends, as the field's text. */
  readonly buffer: string | undefined;
  readonly onBufferChange: (next: string | undefined) => void;
  /** Prefix of the field ids, unique per service on the page. */
  readonly idScope: string;
}

/** Digits only, no leading zero, never above the longest buffer a service may set. */
function bufferText(raw: string): string | undefined {
  const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (digits === "") return undefined;
  return Number(digits) > MAX_BUFFER_MINUTES ? String(MAX_BUFFER_MINUTES) : digits;
}

/**
 * A service's own pacing cap: most covers seated per window. It can only lower what the venue and
 * Tonight already allow. Empty means no cap of its own. Digits only, so a cap is a whole number.
 */
export function ServicePacingFields({
  pacing,
  onChange,
  buffer,
  onBufferChange,
  idScope,
}: ServicePacingFieldsProps) {
  const { t } = useTranslation();
  const windowMinutes = pacing?.windowMinutes ?? DEFAULT_WINDOW;
  const windows = PACING_WINDOWS.some((n) => n === windowMinutes)
    ? PACING_WINDOWS
    : [...PACING_WINDOWS, windowMinutes].sort((a, b) => a - b);
  const covers = pacing?.covers ?? "";
  return (
    <div className={styles.pacing}>
      <Input
        id={`${idScope}-pacing-covers`}
        label={t("availability.quickSetup.pacing.covers")}
        hint={t("availability.quickSetup.pacing.hint")}
        inputMode="numeric"
        value={covers}
        maxLength={3}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").replace(/^0+/, "");
          onChange(digits === "" ? undefined : { covers: digits, windowMinutes });
        }}
      />
      {covers !== "" && (
        <Select
          id={`${idScope}-pacing-window`}
          label={t("availability.quickSetup.pacing.window")}
          value={String(windowMinutes)}
          options={windows.map((n) => ({
            value: String(n),
            label: t("availabilityHub.serviceFields.minutes", { minutes: n }),
          }))}
          onChange={(value) => onChange({ covers, windowMinutes: Number(value) })}
        />
      )}
      <Input
        id={`${idScope}-buffer`}
        label={t("availability.quickSetup.buffer.label")}
        hint={t("availability.quickSetup.buffer.hint")}
        inputMode="numeric"
        value={buffer ?? ""}
        maxLength={3}
        onChange={(e) => onBufferChange(bufferText(e.target.value))}
      />
    </div>
  );
}
