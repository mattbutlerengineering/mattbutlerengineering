import { useTranslation } from "react-i18next";
import { Toggle } from "@mattbutlerengineering/rialto";
import type { KeepAwakeControl } from "../hooks/useKeepAwake.js";

/** Switch for `useKeepAwake`; renders nothing where the browser cannot hold the screen on. */
export function KeepAwake({ enabled, failed, setEnabled }: KeepAwakeControl) {
  const { t } = useTranslation();
  if (!navigator.wakeLock) return null;
  return (
    <Toggle
      label={t("hostStand.keepAwake")}
      checked={enabled}
      onCheckedChange={setEnabled}
      error={failed}
      hint={failed ? t("hostStand.wakeFailed") : undefined}
    />
  );
}
