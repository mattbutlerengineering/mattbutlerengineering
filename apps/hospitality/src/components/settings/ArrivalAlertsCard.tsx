import { useTranslation } from "react-i18next";
import { Card, Stack, Text, Toggle } from "@mattbutlerengineering/rialto";
import { useArrivalChimeMuted } from "../../hooks/useArrivalAlerts.js";
import { setArrivalChimeMuted } from "../../lib/arrival-chime.js";

/** The arrival chime, muted on this device only. */
export function ArrivalAlertsCard() {
  const { t } = useTranslation();
  const muted = useArrivalChimeMuted();
  return (
    <Card title={t("arrivalAlerts.settingsTitle")}>
      <Stack gap="sm">
        <Toggle
          label={t("arrivalAlerts.muteLabel")}
          checked={muted}
          onCheckedChange={setArrivalChimeMuted}
        />
        <Text variant="caption" color="secondary">
          {t("arrivalAlerts.muteHint")}
        </Text>
      </Stack>
    </Card>
  );
}
