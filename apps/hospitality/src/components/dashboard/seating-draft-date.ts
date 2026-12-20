export interface ApplySeatingDraft {
  readonly weekday: number;
  readonly minute: number;
  readonly time: string;
  readonly date: string;
}

/** Next calendar date (YYYY-MM-DD) on or after `today` falling on `weekday` (0 = Sunday..6 = Saturday). */
export function nextDateForWeekday(weekday: number, today: string): string {
  const base = new Date(`${today}T00:00:00Z`);
  const delta = (weekday - base.getUTCDay() + 7) % 7;
  base.setUTCDate(base.getUTCDate() + delta);
  return base.toISOString().slice(0, 10);
}
