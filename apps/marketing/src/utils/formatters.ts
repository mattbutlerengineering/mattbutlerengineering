// --- Service status types (shared with StatusPage) ---

export interface ServiceStatus {
  readonly name: string;
  readonly url: string;
  readonly status: "ok" | "degraded" | "error" | "loading";
  readonly version?: string;
  readonly latency?: number;
  readonly checkedAt?: string;
  /** Owner-readable reason shown under a degraded/error row (#9016). */
  readonly note?: string;
}

// --- Status badge variant / label / overall ---

export function statusVariant(status: string): "success" | "warning" | "error" | "neutral" {
  switch (status) {
    case "ok":
      return "success";
    case "degraded":
      return "warning";
    case "error":
      return "error";
    default:
      return "neutral";
  }
}

export function statusLabel(status: string): string {
  switch (status) {
    case "ok":
      return "Operational";
    case "degraded":
      return "Degraded";
    case "error":
      return "Down";
    case "loading":
      return "Checking...";
    default:
      return "Unknown";
  }
}

export function overallStatus(statuses: ServiceStatus[]): "ok" | "degraded" | "error" | "loading" {
  if (statuses.some((s) => s.status === "loading")) return "loading";
  if (statuses.every((s) => s.status === "ok")) return "ok";
  if (statuses.some((s) => s.status === "error")) return "error";
  return "degraded";
}

// --- Sensor status ---

export function formatSensorStatus(available: boolean): string {
  return available ? "Available" : "Unavailable";
}

/**
 * Badge variant for a sensor row. Unavailable is `warning`, not `error`: a
 * sensor with no reading is a measurement gap, not a failing system (#10349).
 */
export function getSensorVariant(available: boolean): "success" | "warning" {
  return available ? "success" : "warning";
}

/**
 * Badge variant for a production-health endpoint. The statuses are the
 * collector's (`scripts/check-endpoint.mjs`): `degraded` answers 200 with a
 * degraded body, so it warns, as on the Status page; every other non-healthy
 * value (`unreachable`, `error`, `client-error`, `pattern-mismatch`) failed.
 */
export function endpointVariant(status: string): "success" | "warning" | "error" {
  if (status === "healthy") return "success";
  return status === "degraded" ? "warning" : "error";
}

// --- Number / date formatters ---

function parseValidDate(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Format a whole-number percentage (0–100 input).
 * e.g. formatPercent(95.5) → "95.5%"
 */
export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  return `${rounded}%`;
}

/**
 * Clamp a percentage value to `[0, 100]`, returning `0` for non-finite inputs
 * (e.g. `0 / 0` when a total is zero).
 */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/**
 * Format a ratio (0–1 input) as a percentage with one decimal place.
 * e.g. formatRatio(0.951) → "95.1%"
 */
export function formatRatio(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

/**
 * Format a wall-clock span in hours: under a day as hours, otherwise whole days.
 * e.g. formatWallClock(5) → "5 hours", formatWallClock(48) → "2 days"
 */
export function formatWallClock(hours: number): string {
  if (!Number.isFinite(hours)) return "—";
  if (hours < 24) {
    const h = Math.max(1, Math.round(hours));
    return `${h} ${h === 1 ? "hour" : "hours"}`;
  }
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

export function formatDate(iso: string): string {
  const date = parseValidDate(iso);
  if (!date) return "Unknown";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Format a build-time measurement instant as the calendar day it was taken.
 *
 * Pinned to UTC — the repo-stats snapshot records an instant, but the proof
 * strip reports a day, and a local-timezone read would show the previous day
 * for every viewer west of GMT.
 */
export function formatMeasuredAt(iso: string): string {
  const date = parseValidDate(iso);
  if (!date) return "Unknown";
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function formatTimestamp(value: string | null | undefined): string {
  if (value == null) return "Never";
  const date = parseValidDate(value);
  if (!date) return "Unknown";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * Date, time and timezone, always rendered in UTC so the output never depends
 * on the viewer's or the test runner's locale (#9814).
 */
export function formatTimestampWithZone(value: string | null | undefined): string {
  if (value == null) return "Never";
  const date = parseValidDate(value);
  if (!date) return "Unknown";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

const STALE_THRESHOLD_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Returns true when an ISO timestamp is older than the 14-day freshness
 * window — used to flag dashboards showing out-of-date data.
 */
export function isStale(generatedAt: string, now: Date = new Date()): boolean {
  const generatedMs = new Date(generatedAt).getTime();
  const nowMs = now.getTime();
  if (!Number.isFinite(generatedMs) || !Number.isFinite(nowMs)) return true;
  return (nowMs - generatedMs) / MS_PER_DAY > STALE_THRESHOLD_DAYS;
}

const DEFAULT_REPORT_STALE_THRESHOLD_HOURS = 26;
const MS_PER_HOUR = 60 * 60 * 1000;

/**
 * Returns true when an ISO timestamp is older than `thresholdHours` — used by
 * the AI-health dashboard to flag a sensor report snapshot as stale. Distinct
 * from `isStale` (day-granular, used by the ACMM metrics dashboard): the
 * default is 26h (24h daily cadence + 2h merge slack) to catch missed runs.
 */
export function isReportStale(
  generatedAt: string,
  thresholdHours: number = DEFAULT_REPORT_STALE_THRESHOLD_HOURS,
  now: Date = new Date()
): boolean {
  const generatedMs = new Date(generatedAt).getTime();
  const nowMs = now.getTime();
  if (
    !Number.isFinite(generatedMs) ||
    !Number.isFinite(nowMs) ||
    !Number.isFinite(thresholdHours)
  ) {
    return true;
  }
  return (nowMs - generatedMs) / MS_PER_HOUR > thresholdHours;
}

/**
 * What an eval pass rate averages, or null for a report written before the
 * window was published. The rate is a rolling average, not one run's result.
 */
export function formatEvalWindow(behavioral: {
  readonly evalsWindowDays?: number | null;
  readonly evalsResultCount?: number | null;
}): string | null {
  const { evalsWindowDays: days, evalsResultCount: results } = behavioral;
  if (!days || !results) return null;
  return `${days}-day average of ${results} task ${results === 1 ? "result" : "results"}`;
}
