export interface SweepTimer {
  start(): void;
  stop(): void;
}

/** Runs `sweep` once after `startupDelayMs`, then every `intervalMs`; never two at a time. */
export function createSweepTimer(
  sweep: () => Promise<unknown>,
  onError: (err: unknown) => void,
  { intervalMs, startupDelayMs }: { intervalMs: number; startupDelayMs: number }
): SweepTimer {
  let startup: ReturnType<typeof setTimeout> | null = null;
  let interval: ReturnType<typeof setInterval> | null = null;
  let running = false;

  const tick = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await sweep();
    } catch (err) {
      onError(err);
    } finally {
      running = false;
    }
  };

  return {
    start() {
      if (startup !== null || interval !== null) return;
      startup = setTimeout(() => {
        startup = null;
        void tick();
        interval = setInterval(() => void tick(), intervalMs);
      }, startupDelayMs);
    },
    stop() {
      if (startup !== null) clearTimeout(startup);
      if (interval !== null) clearInterval(interval);
      startup = null;
      interval = null;
    },
  };
}
