import { z } from "zod";

/**
 * Compact per-conversation entity ledger (#12945).
 * Stores up to 10 recently referenced `{ kind, id, label }` tuples on `ChatConversation`
 * so follow-up turns ("move her to 8:15") resolve IDs from the trailing dynamic prompt
 * suffix without re-running lookup tools. Labels are treated as untrusted data and
 * never hold guest emails or phone numbers.
 */

export const MAX_RECENT_ENTITIES = 10;
const LABEL_MAX_LENGTH = 80;
const SAFE_ID_PATTERN = /^[\w-]{1,64}$/;

export const RECENT_ENTITY_KINDS = [
  "guest",
  "reservation",
  "table",
  "waitlistEntry",
  "menu",
  "floorPlan",
] as const;

export type RecentEntityKind = (typeof RECENT_ENTITY_KINDS)[number];

export interface RecentEntity {
  readonly kind: RecentEntityKind;
  readonly id: string;
  readonly label: string;
}

export const RecentEntitySchema = z.object({
  kind: z.enum(RECENT_ENTITY_KINDS),
  id: z.string().regex(SAFE_ID_PATTERN),
  label: z.string().min(1).max(LABEL_MAX_LENGTH),
});

/** Strip control chars, newlines, quotes and remote markup (`![`, `<`) from an untrusted label. */
export function sanitizeEntityLabel(raw: string): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex -- deliberately stripping ASCII control chars from untrusted labels
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replaceAll("![", "")
    .replaceAll("<", "")
    .replaceAll('"', "'")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, LABEL_MAX_LENGTH);
}

function normalizeEntity(candidate: unknown): RecentEntity | undefined {
  if (typeof candidate !== "object" || candidate === null) return undefined;
  const rec = candidate as Record<string, unknown>;
  if (
    typeof rec.kind !== "string" ||
    !(RECENT_ENTITY_KINDS as readonly string[]).includes(rec.kind)
  ) {
    return undefined;
  }
  if (typeof rec.id !== "string" || !SAFE_ID_PATTERN.test(rec.id)) return undefined;
  if (typeof rec.label !== "string") return undefined;
  const label = sanitizeEntityLabel(rec.label);
  if (!label) return undefined;
  return { kind: rec.kind as RecentEntityKind, id: rec.id, label };
}

/** Fail-closed parser for JSON loaded from `ChatConversation.recentEntities`. */
export function parseRecentEntities(raw: unknown): RecentEntity[] {
  if (!Array.isArray(raw)) return [];
  const out: RecentEntity[] = [];
  for (const item of raw) {
    const normalized = normalizeEntity(item);
    if (normalized) out.push(normalized);
    if (out.length >= MAX_RECENT_ENTITIES) break;
  }
  return out;
}

/**
 * Merges `incoming` entities ahead of `existing`, deduplicating by `(kind, id)`
 * so the newest label/reference wins, and caps at {@link MAX_RECENT_ENTITIES}.
 */
export function mergeRecentEntities(
  existing: readonly RecentEntity[],
  incoming: readonly RecentEntity[]
): RecentEntity[] {
  const merged: RecentEntity[] = [];
  const seen = new Set<string>();
  for (const raw of [...incoming, ...existing]) {
    const entity = normalizeEntity(raw);
    if (!entity) continue;
    const key = `${entity.kind}:${entity.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(entity);
    if (merged.length >= MAX_RECENT_ENTITIES) break;
  }
  return merged;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => asRecord(item) !== undefined)
    : [];
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function reservationLabel(row: Record<string, unknown>, fallbackName?: string): string {
  const name = str(row.guestName) ?? fallbackName ?? "Guest";
  const date = str(row.date);
  const time = str(row.localTime);
  const when = date && time ? `${date} ${time}` : (time ?? date);
  return when ? `${name} (${when})` : name;
}

function pushEntity(list: RecentEntity[], kind: RecentEntityKind, id: unknown, label: unknown) {
  const normalized = normalizeEntity({ kind, id, label });
  if (normalized) list.push(normalized);
}

function extractReservationEntities(
  rows: readonly Record<string, unknown>[],
  fallbackGuestName?: string
): RecentEntity[] {
  const found: RecentEntity[] = [];
  for (const row of rows) {
    pushEntity(found, "reservation", row.id, reservationLabel(row, fallbackGuestName));
    if (row.guestId) {
      pushEntity(found, "guest", row.guestId, str(row.guestName) ?? fallbackGuestName);
    }
  }
  return found;
}

/**
 * Extracts referenced venue entities from a tool's output so later turns can
 * reuse their IDs without re-calling lookup tools. Ignores error results.
 */
export function extractEntitiesFromToolResult(toolName: string, output: unknown): RecentEntity[] {
  const rec = asRecord(output);
  if (!rec || typeof rec.error === "string") return [];
  const found: RecentEntity[] = [];

  switch (toolName) {
    case "search_guests":
      for (const g of asRecords(rec.guests)) {
        pushEntity(found, "guest", g.id, g.name);
      }
      break;
    case "get_guest_dossier": {
      const guest = asRecord(rec.guest);
      const guestName = guest ? str(guest.name) : undefined;
      if (guest) pushEntity(found, "guest", guest.id, guestName);
      found.push(...extractReservationEntities(asRecords(rec.upcomingReservations), guestName));
      found.push(...extractReservationEntities(asRecords(rec.recentReservations), guestName));
      break;
    }
    case "lookup_reservation":
    case "list_today_reservations":
      found.push(...extractReservationEntities(asRecords(rec.reservations)));
      break;
    case "create_reservation":
    case "modify_reservation":
    case "seat_walk_in":
    case "seat_reservation":
    case "cancel_reservation":
    case "mark_no_show": {
      const reservation = asRecord(rec.reservation);
      if (reservation) found.push(...extractReservationEntities([reservation]));
      break;
    }
    case "get_tonight_overview": {
      const briefing = asRecord(rec.briefing);
      if (briefing) found.push(...extractReservationEntities(asRecords(briefing.seatings)));
      const waitlist = asRecord(rec.waitlist);
      if (waitlist) {
        for (const p of asRecords(waitlist.parties)) {
          pushEntity(found, "waitlistEntry", p.id, p.guestName);
        }
      }
      break;
    }
    case "get_table_status":
      for (const t of asRecords(rec.tables)) {
        pushEntity(found, "table", t.id, str(t.name) ?? str(t.tableNumber));
      }
      break;
    case "update_table_status": {
      const table = asRecord(rec.table);
      if (table) pushEntity(found, "table", table.id, str(table.name) ?? str(table.tableNumber));
      break;
    }
    case "list_floor_plans":
      for (const fp of asRecords(rec.floorPlans)) {
        pushEntity(found, "floorPlan", fp.id, fp.name);
      }
      break;
    default:
      break;
  }

  return mergeRecentEntities([], found);
}
