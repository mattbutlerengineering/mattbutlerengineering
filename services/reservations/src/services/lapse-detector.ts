export interface LapseResult {
  /** Average days between visits (0 if fewer than 2 visits). */
  avgFrequencyDays: number;
  /** Days since the most recent visit. */
  daysSinceLastVisit: number;
  /** True when daysSinceLastVisit > avgFrequencyDays * 2 and visitCount >= 3. */
  isLapsing: boolean;
}

/** A guest is lapsing once this many of their usual gaps have passed without a visit. */
export const LAPSE_GAPS = 2;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Pure lapse detection function.
 *
 * @param visitDates - ISO date strings of past visits (any order).
 * @returns LapseResult with avgFrequencyDays, daysSinceLastVisit, isLapsing.
 */
export function detectLapse(visitDates: string[]): LapseResult {
  const LAPSE_MIN_VISITS = 3;

  const sorted = visitDates
    .map((d) => Date.parse(d))
    .filter((ms) => Number.isFinite(ms))
    .sort((a, b) => a - b);

  if (sorted.length < LAPSE_MIN_VISITS) {
    return { avgFrequencyDays: 0, daysSinceLastVisit: 0, isLapsing: false };
  }

  // Average gap between consecutive visits
  let totalGap = 0;
  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i];
    const previous = sorted[i - 1];
    if (current === undefined || previous === undefined) continue;
    totalGap += current - previous;
  }
  const avgFrequencyDays = totalGap / (sorted.length - 1) / DAY_MS;

  const lastVisit = sorted[sorted.length - 1];
  if (lastVisit === undefined) {
    return { avgFrequencyDays, daysSinceLastVisit: 0, isLapsing: false };
  }
  const daysSinceLastVisit = Math.max(0, (Date.now() - lastVisit) / DAY_MS);

  const isLapsing = avgFrequencyDays > 0 && daysSinceLastVisit > avgFrequencyDays * LAPSE_GAPS;

  return { avgFrequencyDays, daysSinceLastVisit, isLapsing };
}
