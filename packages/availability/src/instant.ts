import { addDays } from "./civil-date.js";
import { MINUTES_PER_DAY, type ServiceDate } from "./types.js";

/**
 * The only crossings between venue wall-clock time and instants. DST-correct:
 * a nonexistent wall time (spring-forward gap) yields `null`, and an ambiguous
 * one (fall-back repeat) resolves to its first occurrence.
 */

const MS_PER_MINUTE = 60_000;
// IANA UTC offsets span -12:00 to +14:00 (e.g. Pacific/Chatham +13:45, Pacific/Auckland +13:00),
// so probing ±14h guarantees bracketing the real UTC instant on both sides of any DST transition.
const PROBE_MS = 14 * 60 * MS_PER_MINUTE;
const BLOCK_MINUTES = 12 * 60;
const MAX_BLOCK_CACHE_PER_TZ = 4_096;
const MAX_OFFSET_CACHE_PER_TZ = 8_192;

const formatters = new Map<string, Intl.DateTimeFormat>();
/**
 * 12-hour UTC block cache: maps `Math.floor(flooredMinute / BLOCK_MINUTES)` to
 * the constant offset across `[blockStart, blockEnd]` when both endpoints share
 * the same offset, or `null` when a DST/offset transition occurs inside the
 * block (falling back to the exact per-minute `offsetCaches` lookup).
 *
 * Since no IANA timezone transitions and reverts back to the same offset within
 * 12 hours, equal endpoint offsets guarantee a constant offset for every minute
 * in the block — cutting `Intl.DateTimeFormat.formatToParts` calls by ~66x over
 * a 60-day calendar while remaining exact for 30-min/45-min DST zones and LMT.
 */
const blockCaches = new Map<string, Map<number, number | null>>();
const offsetCaches = new Map<string, Map<number, number>>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  const cached = formatters.get(tz);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  formatters.set(tz, created);
  return created;
}

interface WallFields {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function wallFieldsOf(instantMs: number, tz: string): WallFields {
  const parts = formatterFor(tz).formatToParts(new Date(instantMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i]!;
    switch (p.type) {
      case "year":
        year = Number(p.value);
        break;
      case "month":
        month = Number(p.value);
        break;
      case "day":
        day = Number(p.value);
        break;
      case "hour":
        hour = Number(p.value);
        break;
      case "minute":
        minute = Number(p.value);
        break;
    }
  }
  return { year, month, day, hour, minute };
}

function rawOffsetAtMinute(flooredMinute: number, tz: string): number {
  const flooredInstant = flooredMinute * MS_PER_MINUTE;
  const w = wallFieldsOf(flooredInstant, tz);
  const wallMs = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return wallMs - flooredInstant;
}

function minuteOffsetAt(flooredMinute: number, tz: string): number {
  let tzCache = offsetCaches.get(tz);
  if (tzCache) {
    const cached = tzCache.get(flooredMinute);
    if (cached !== undefined) return cached;
    if (tzCache.size >= MAX_OFFSET_CACHE_PER_TZ) tzCache.clear();
  } else {
    tzCache = new Map();
    offsetCaches.set(tz, tzCache);
  }
  const offset = rawOffsetAtMinute(flooredMinute, tz);
  tzCache.set(flooredMinute, offset);
  return offset;
}

/** Offset (wall − UTC) in ms at an instant, at minute precision. */
function offsetAt(instantMs: number, tz: string): number {
  if (tz === "UTC" || tz === "Etc/UTC") return 0;
  const flooredMinute = Math.floor(instantMs / MS_PER_MINUTE);
  const blockIndex = Math.floor(flooredMinute / BLOCK_MINUTES);
  let tzBlocks = blockCaches.get(tz);
  if (tzBlocks) {
    const blockOffset = tzBlocks.get(blockIndex);
    if (blockOffset !== undefined) {
      return blockOffset !== null ? blockOffset : minuteOffsetAt(flooredMinute, tz);
    }
    if (tzBlocks.size >= MAX_BLOCK_CACHE_PER_TZ) tzBlocks.clear();
  } else {
    tzBlocks = new Map();
    blockCaches.set(tz, tzBlocks);
  }
  const blockStart = blockIndex * BLOCK_MINUTES;
  const oStart = rawOffsetAtMinute(blockStart, tz);
  const oEnd = rawOffsetAtMinute(blockStart + BLOCK_MINUTES, tz);
  if (oStart === oEnd) {
    tzBlocks.set(blockIndex, oStart);
    return oStart;
  }
  tzBlocks.set(blockIndex, null);
  return minuteOffsetAt(flooredMinute, tz);
}

/**
 * The instant at which `serviceDate`'s local midnight + `minute` occurs in
 * `tz`. `minute` may exceed 1440 (past-midnight windows). Returns `null` when
 * that wall time does not exist (spring-forward gap).
 */
export function serviceDayInstant(
  serviceDate: ServiceDate,
  minute: number,
  tz: string
): Date | null {
  const dayShift = Math.floor(minute / MINUTES_PER_DAY);
  const civil = dayShift === 0 ? serviceDate : addDays(serviceDate, dayShift);
  const y =
    (civil.charCodeAt(0) - 48) * 1000 +
    (civil.charCodeAt(1) - 48) * 100 +
    (civil.charCodeAt(2) - 48) * 10 +
    (civil.charCodeAt(3) - 48);
  const mo = (civil.charCodeAt(5) - 48) * 10 + (civil.charCodeAt(6) - 48);
  const d = (civil.charCodeAt(8) - 48) * 10 + (civil.charCodeAt(9) - 48);
  const wallMs = Date.UTC(y, mo - 1, d) + (minute - dayShift * MINUTES_PER_DAY) * MS_PER_MINUTE;
  if (tz === "UTC" || tz === "Etc/UTC") return new Date(wallMs);

  // Candidate offsets from either side of the wall time; a candidate is real
  // only if the zone actually uses that offset at the resulting instant.
  const o1 = offsetAt(wallMs - PROBE_MS, tz);
  const o2 = offsetAt(wallMs + PROBE_MS, tz);
  const c1 = wallMs - o1;
  const v1 = offsetAt(c1, tz) === o1;
  if (o1 === o2) {
    return v1 ? new Date(c1) : null;
  }
  const c2 = wallMs - o2;
  const v2 = offsetAt(c2, tz) === o2;
  if (v1 && v2) return new Date(c1 < c2 ? c1 : c2);
  if (v1) return new Date(c1);
  if (v2) return new Date(c2);
  return null;
}

const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);

/** The venue-local civil date and minute-of-day of an instant. */
export function localDateTimeOf(instant: Date, tz: string): { date: ServiceDate; minute: number } {
  const flooredMs = Math.floor(instant.getTime() / MS_PER_MINUTE) * MS_PER_MINUTE;
  const wall = new Date(flooredMs + offsetAt(flooredMs, tz));
  const y = wall.getUTCFullYear();
  const yearStr = y >= 1000 ? `${y}` : String(y).padStart(4, "0");
  return {
    date: `${yearStr}-${pad2(wall.getUTCMonth() + 1)}-${pad2(wall.getUTCDate())}`,
    minute: wall.getUTCHours() * 60 + wall.getUTCMinutes(),
  };
}
