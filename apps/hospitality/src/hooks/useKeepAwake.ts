import { useEffect, useState, useSyncExternalStore } from "react";

function subscribeVisibility(sync: () => void) {
  document.addEventListener("visibilitychange", sync);
  return () => document.removeEventListener("visibilitychange", sync);
}

const isVisible = () => !document.hidden;

/** The choice lasts only for this service screen, never across navigation. */

export interface KeepAwakeControl {
  readonly enabled: boolean;
  /** The device refused, or took the lock back. */
  readonly failed: boolean;
  readonly setEnabled: (enabled: boolean) => void;
}

/** Keeps the screen on while `enabled`, the page is visible and the caller stays mounted. */
export function useKeepAwake(): KeepAwakeControl {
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

  return {
    enabled,
    failed,
    setEnabled: (next) => {
      setFailed(false);
      setEnabled(next);
    },
  };
}
