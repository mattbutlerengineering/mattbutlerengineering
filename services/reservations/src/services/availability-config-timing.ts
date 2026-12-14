import { serviceLog } from "./service-log.js";

/**
 * Step timing for `GET /api/v1/venues/:id/availability/config` (#11673, prep for #11369).
 * A read slower than `SLOW_CONFIG_READ_MS` logs ONE line with where the time went; a
 * faster one logs nothing. The line carries durations and the venue id only, never
 * config content or guest data.
 *
 * Find it in production: `doctl apps logs $DO_APP_ID reservations-api --type=run | grep availability_config_read_slow`.
 */

export const SLOW_CONFIG_READ_MS = 1000;
export const SLOW_CONFIG_READ_MSG = "availability_config_read_slow";

export const CONFIG_READ_STEPS = [
  "txStart",
  "venueLoad",
  "storedConfigLoad",
  "changeLookup",
  "commit",
] as const;
export type ConfigReadStep = (typeof CONFIG_READ_STEPS)[number];

export interface SlowReadFields {
  venueId: string;
  totalMs: number;
  steps: Record<ConfigReadStep, number>;
}

export interface StepTrace {
  /** Times one step that may overlap others (a load). Does not move the lap marker. */
  time<T>(step: ConfigReadStep, fn: () => Promise<T>): Promise<T>;
  /** Charges the time since the last marker to `step`, then moves the marker. */
  lap(step: ConfigReadStep): void;
  /** Moves the marker to now without charging a step. */
  touch(): void;
  /** Logs the slow-read line when the total passed the threshold. */
  flush(): void;
}

export interface StepTraceOptions {
  now?: () => number;
  log?: (fields: SlowReadFields, msg: string) => void;
  thresholdMs?: number;
}

const consoleLog = (fields: SlowReadFields, msg: string): void => serviceLog().warn(fields, msg);

export function createStepTrace(venueId: string, options: StepTraceOptions = {}): StepTrace {
  const {
    now = () => performance.now(),
    log = consoleLog,
    thresholdMs = SLOW_CONFIG_READ_MS,
  } = options;
  const startedAt = now();
  let marker = startedAt;
  const steps = Object.fromEntries(CONFIG_READ_STEPS.map((s) => [s, 0])) as Record<
    ConfigReadStep,
    number
  >;
  return {
    async time(step, fn) {
      const from = now();
      try {
        return await fn();
      } finally {
        steps[step] += now() - from;
      }
    },
    lap(step) {
      const at = now();
      steps[step] += at - marker;
      marker = at;
    },
    touch() {
      marker = now();
    },
    flush() {
      const totalMs = now() - startedAt;
      if (totalMs < thresholdMs) return;
      const rounded = Object.fromEntries(
        CONFIG_READ_STEPS.map((s) => [s, Math.round(steps[s])])
      ) as Record<ConfigReadStep, number>;
      log({ venueId, totalMs: Math.round(totalMs), steps: rounded }, SLOW_CONFIG_READ_MSG);
    },
  };
}
