/**
 * Suggested-table engine (#12760, slice 1). Pure: no I/O, no clock, no
 * mutation. Ranks single tables for a party at a time; table combinations
 * need join data that does not exist yet and are a later slice.
 */

const MS_PER_MIN = 60_000;

export interface SuggestionTable {
  readonly id: string;
  readonly name: string;
  readonly capacity: number;
  readonly minCovers: number;
  readonly maxCovers: number | null;
  readonly sectionId: string | null;
  readonly priority: number;
  /** Epoch ms until which the table is occupied or being reset; null when free. */
  readonly busyUntil: number | null;
}

export interface SuggestionBooking {
  readonly tableId: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface SuggestTablesInput {
  readonly partySize: number;
  readonly atMs: number;
  readonly durationMin: number;
  /** Minimum gap wanted between this party's end and the table's next booking. */
  readonly bufferMin: number;
  readonly tables: readonly SuggestionTable[];
  readonly bookings: readonly SuggestionBooking[];
}

export type SuggestionRank = "pick" | "runner-up" | "other";

export interface TableSuggestion {
  readonly tableId: string;
  readonly rank: SuggestionRank;
  readonly score: number;
  readonly reason: string;
}

const WASTE_WEIGHT = 10;
const SQUEEZE_PENALTY = 25;
const SECTION_LOAD_WEIGHT = 3;

interface Candidate {
  readonly table: SuggestionTable;
  readonly score: number;
  readonly reason: string;
}

function canSeat(table: SuggestionTable, partySize: number): boolean {
  const max = Math.min(table.capacity, table.maxCovers ?? table.capacity);
  return partySize >= table.minCovers && partySize <= max;
}

function sectionLoads(input: SuggestTablesInput): ReadonlyMap<string, number> {
  const sectionOf = new Map(input.tables.map((t) => [t.id, t.sectionId]));
  const loads = new Map<string, number>();
  for (const b of input.bookings) {
    const section = sectionOf.get(b.tableId);
    if (section && b.startMs <= input.atMs && input.atMs < b.endMs) {
      loads.set(section, (loads.get(section) ?? 0) + 1);
    }
  }
  return loads;
}

function evaluate(
  table: SuggestionTable,
  input: SuggestTablesInput,
  loads: ReadonlyMap<string, number>,
  lightestLoad: number
): Candidate | null {
  if (!canSeat(table, input.partySize)) return null;
  if (table.busyUntil !== null && table.busyUntil > input.atMs) return null;

  const endMs = input.atMs + input.durationMin * MS_PER_MIN;
  const mine = input.bookings.filter((b) => b.tableId === table.id);
  if (mine.some((b) => b.startMs < endMs && b.endMs > input.atMs)) return null;

  const waste = table.capacity - input.partySize;
  const reasons: string[] = [
    waste === 0 ? `Exact fit for ${input.partySize}` : `Seats ${table.capacity}, ${waste} spare`,
  ];
  let score = waste * WASTE_WEIGHT + table.priority * -0.1;

  const nextStart = mine
    .filter((b) => b.startMs >= endMs)
    .reduce<number | null>((min, b) => (min === null || b.startMs < min ? b.startMs : min), null);
  if (nextStart !== null && nextStart - endMs < input.bufferMin * MS_PER_MIN) {
    score += SQUEEZE_PENALTY;
    reasons.push(`next booking in ${Math.round((nextStart - endMs) / MS_PER_MIN)} min after turn`);
  }

  const load = table.sectionId ? (loads.get(table.sectionId) ?? 0) : 0;
  score += load * SECTION_LOAD_WEIGHT;
  if (table.sectionId && load === lightestLoad && loads.size > 0) {
    reasons.push("lighter section");
  }

  return { table, score, reason: reasons.join("; ") };
}

export function suggestTables(input: SuggestTablesInput): readonly TableSuggestion[] {
  const loads = sectionLoads(input);
  const sectionIds = new Set(
    input.tables.map((t) => t.sectionId).filter((s): s is string => s !== null)
  );
  const lightestLoad = Math.min(...[...sectionIds].map((s) => loads.get(s) ?? 0), Infinity);

  return input.tables
    .map((t) => evaluate(t, input, loads, lightestLoad))
    .filter((c): c is Candidate => c !== null)
    .sort(
      (a, b) =>
        a.score - b.score ||
        b.table.priority - a.table.priority ||
        a.table.name.localeCompare(b.table.name)
    )
    .map((c, i) => ({
      tableId: c.table.id,
      rank: i === 0 ? "pick" : i === 1 ? "runner-up" : "other",
      score: c.score,
      reason: c.reason,
    }));
}
