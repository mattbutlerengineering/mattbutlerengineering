import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Button, Text } from "@mattbutlerengineering/rialto";

function subscribeVisibility(sync: () => void) {
  document.addEventListener("visibilitychange", sync);
  return () => document.removeEventListener("visibilitychange", sync);
}

const isVisible = () => !document.hidden;

/** The choice lasts only for this service screen, never across navigation. */
export function KeepAwake() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(false);
  const [failed, setFailed] = useState(false);
  const visible = useSyncExternalStore(subscribeVisibility, isVisible);

  useEffect(() => {
    if (!enabled || !visible || document.hidden) return;
    let disposed = false;
    let lock: WakeLockSentinel | undefined;
    const unavailable = () => {
      if (disposed || document.hidden) return;
      setFailed(true);
      setEnabled(false);
    };
    void navigator.wakeLock.request("screen").then((sentinel) => {
      if (disposed) {
        void sentinel.release();
        return;
      }
      if (sentinel.released) return unavailable();
      lock = sentinel;
      lock.addEventListener("release", unavailable);
    }, unavailable);
    return () => {
      disposed = true;
      lock?.removeEventListener("release", unavailable);
      void lock?.release();
    };
  }, [enabled, visible]);

  if (!navigator.wakeLock) return null;
  return (
    <>
      <Button
        variant="secondary"
        aria-pressed={enabled}
        onClick={() => {
          setFailed(false);
          setEnabled(!enabled);
        }}
      >
        {t("hostStand.keepAwake")}
      </Button>
      {failed && (
        <Text role="status" variant="caption">
          {t("hostStand.wakeFailed")}
        </Text>
      )}
    </>
  );
}
