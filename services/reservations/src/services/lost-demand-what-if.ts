import {
  addDays,
  expandSectionBlocks,
  resolveDayV2,
  weekdayIndexOf,
  type ResolvedService,
} from "@mbe/availability";
import { PREVIEW_PARTY_DEFAULT, PREVIEW_PARTY_MAX, countWeekday } from "@mbe/types";
import type {
  AvailabilityConfigV2,
  AvailabilityConfigV2Changes,
  DateExceptionServiceV2,
  LostDemandWhatIf,
  PreviewAvailabilityV2Parsed,
  Seating,
} from "@mbe/types";
import { prisma } from "./database.js";
import {
  getAvailabilityConfigV2,
  previewAvailabilityConfigV2,
  type PreviewOutcomeV2,
} from "./availability-config-v2.js";
import { ANY_TIME_MINUTE } from "./lost-demand.js";
import { defaultWindowStart, lostDemandReportService } from "./lost-demand-report.js";

/**
 * "Add a seating at X" what-if on the Lost Demand Ledger (#9486). Read-only: the
 * candidate seating is an UNSAVED `different_hours` draft run through the V2
 * availability preview, so it never changes availability.
 */

export const SEATING_WINDOW_MINUTES = 30;
const SEATING_TAIL_MINUTES = 60;
const MINUTES_PER_DAY = 24 * 60;
const MAX_DATE_SEARCH_DAYS = 7;
export const MAX_PREVIEWED_PARTY_SIZES = 8;
const DRAFT_RULE_ID = "what-if-seating";

export interface SearchRow {
  date: string;
  requestedMinute: number;
  partySize: number;
  searches: number;
}

export interface WhatIfDeps {
  getConfigV2(venueId: string, now: Date): Promise<{ config: AvailabilityConfigV2 } | null>;
  today(venueId: string, now: Date): Promise<string>;
  readSearches(params: { venueId: string; from: string; to: string }): Promise<SearchRow[]>;
  previewV2(
    venueId: string,
    body: PreviewAvailabilityV2Parsed,
    now: Date
  ): Promise<PreviewOutcomeV2>;
}

export interface EstimateParams {
  venueId: string;
  weekday: number;
  minute: number;
  minParty?: number;
  maxParty?: number;
  from?: string;
  to?: string;
  now: Date;
}

const listedMinutes = (opensAt: number, lastSeatingAt: number, seating: Seating): number[] =>
  "interval" in seating
    ? Array.from(
        { length: Math.floor((lastSeatingAt - opensAt) / seating.interval) + 1 },
        (_, k) => opensAt + k * seating.interval
      )
    : [...seating.fixed];

const distanceTo = (s: { opensAt: number; closesAt: number }, minute: number): number =>
  Math.max(s.opensAt - minute, minute - s.closesAt, 0);

/** Every booking rule of a resolved service, so the draft books as the service itself does (#14833). */
function rulesOf(s: ResolvedService): DateExceptionServiceV2["rules"] {
  const { pacing, bufferMinutes, partyRange, durationRules } = s;
  if (!pacing && !bufferMinutes && !partyRange && !durationRules) return undefined;
  return {
    version: 1,
    ...(pacing ? { pacing } : {}),
    ...(bufferMinutes ? { bufferMinutes } : {}),
    ...(partyRange ? { partyRange } : {}),
    ...(durationRules ? { durationRules } : {}),
  };
}

/**
 * `minute` counted from the start of the service day. Searches are stored by clock time, so at a
 * venue open late 12:30 AM is the end of the night (1470), not half an hour into the day (#14865).
 */
function serviceMinute(services: readonly ResolvedService[], minute: number): number {
  const nearest = (m: number) => Math.min(...services.map((s) => distanceTo(s, m)));
  const nextMorning = minute + MINUTES_PER_DAY;
  return nearest(nextMorning) < nearest(minute) ? nextMorning : minute;
}

/** Builds a one-date `different_hours` exception draft adding clock time `clockMinute` to the nearest service. */
export function buildSeatingDraftV2(
  config: AvailabilityConfigV2,
  focusDate: string,
  clockMinute: number
):
  | { kind: "closed" }
  | {
      kind: "draft";
      changes: AvailabilityConfigV2Changes;
      focusDate: string;
      /** The added seating, in minutes from the start of the service day. */
      minute: number;
    } {
  const { services } = resolveDayV2(
    {
      timezone: "UTC",
      config: {
        ...config,
        availabilityBlocks: expandSectionBlocks(config.availabilityBlocks, new Map()),
      },
    },
    focusDate
  );
  if (services.length === 0) return { kind: "closed" };
  const minute = serviceMinute(services, clockMinute);
  const target = services.reduce((best, s) =>
    distanceTo(s, minute) < distanceTo(best, minute) ? s : best
  );
  const resolved: DateExceptionServiceV2[] = services.map((s) => {
    const rules = rulesOf(s);
    const base: DateExceptionServiceV2 = {
      venueServiceId: s.venueServiceId,
      opensAt: s.opensAt,
      lastSeatingAt: s.lastSeatingAt,
      closesAt: s.closesAt,
      seating: s.seating,
      bookingTypes: s.bookingTypes,
      ...(rules ? { rules } : {}),
    };
    if (s !== target) return base;
    const times = new Set([...listedMinutes(s.opensAt, s.lastSeatingAt, s.seating), minute]);
    return {
      ...base,
      opensAt: Math.min(s.opensAt, minute),
      lastSeatingAt: Math.max(s.lastSeatingAt, minute),
      closesAt: Math.max(s.closesAt, minute + SEATING_TAIL_MINUTES),
      seating: { version: 1, fixed: [...times].sort((a, b) => a - b) },
    };
  });
  const replacedIds = config.dateExceptions
    .filter((e) => !e.deletedAt && e.startsOn === focusDate && e.endsOn === focusDate)
    .map((e) => e.id);
  return {
    kind: "draft",
    focusDate,
    minute,
    changes: {
      upsert: {
        dateExceptions: [
          {
            id: DRAFT_RULE_ID,
            kind: "different_hours",
            startsOn: focusDate,
            endsOn: focusDate,
            services: { version: 1, services: resolved },
            source: "manual",
          },
        ],
      },
      remove: replacedIds.length > 0 ? { dateExceptions: replacedIds } : {},
    },
  };
}

function nextOccurrence(today: string, weekday: number): string {
  for (let i = 1; i <= MAX_DATE_SEARCH_DAYS; i++) {
    const date = addDays(today, i);
    if (weekdayIndexOf(date) === weekday) return date;
  }
  return addDays(today, 1);
}

const clampParty = (n: number): number => Math.min(Math.max(n, 1), PREVIEW_PARTY_MAX);

function busiestPartySizes(rows: readonly SearchRow[]): number[] {
  const bySize = new Map<number, number>();
  for (const r of rows) {
    if (r.partySize <= PREVIEW_PARTY_MAX) {
      bySize.set(r.partySize, (bySize.get(r.partySize) ?? 0) + r.searches);
    }
  }
  return [...bySize.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, MAX_PREVIEWED_PARTY_SIZES)
    .map(([size]) => size);
}

async function servedPartiesV2(
  deps: Pick<WhatIfDeps, "previewV2">,
  venueId: string,
  draft: { changes: AvailabilityConfigV2Changes; focusDate: string; minute: number },
  sizes: readonly number[],
  now: Date
): Promise<{ blocked: boolean; served: Set<number> }> {
  const served = new Set<number>();
  for (const partySize of sizes) {
    const outcome = await deps.previewV2(
      venueId,
      {
        draft: { changes: draft.changes },
        scope: { from: draft.focusDate },
        focusDate: draft.focusDate,
        strandedOffset: 0,
        compareWith: "saved",
        partySize,
      },
      now
    );
    if (outcome.kind !== "ok") return { blocked: true, served: new Set() };
    const day = outcome.result.days.find((d) => d.serviceDate === draft.focusDate);
    if (day?.added.includes(draft.minute)) served.add(partySize);
  }
  return { blocked: false, served };
}

export async function estimateNewSeating(
  params: EstimateParams,
  deps: WhatIfDeps
): Promise<LostDemandWhatIf> {
  const { venueId, weekday, minute, now } = params;
  const minParty = params.minParty ?? null;
  const maxParty = params.maxParty ?? null;
  const to = params.to ?? (await deps.today(venueId, now));
  const from = params.from ?? defaultWindowStart(to);
  const windowStart = Math.max(minute - SEATING_WINDOW_MINUTES, 0);
  const windowEnd = Math.min(minute + SEATING_WINDOW_MINUTES, MINUTES_PER_DAY);

  const rows = (await deps.readSearches({ venueId, from, to })).filter(
    (r) =>
      new Date(`${r.date}T00:00:00.000Z`).getUTCDay() === weekday &&
      (minParty === null || r.partySize >= minParty) &&
      (maxParty === null || r.partySize <= maxParty)
  );
  const anyTimeSearches = rows
    .filter((r) => r.requestedMinute === ANY_TIME_MINUTE)
    .reduce((sum, r) => sum + r.searches, 0);
  const inWindow = rows.filter(
    (r) => r.requestedMinute >= windowStart && r.requestedMinute < windowEnd
  );

  const nights = countWeekday(from, to, weekday);
  const result = (outcome: LostDemandWhatIf["outcome"], searches: number): LostDemandWhatIf => ({
    venueId,
    from,
    to,
    weekday,
    minute,
    outcome,
    searches,
    windowStart,
    windowEnd,
    minParty,
    maxParty,
    anyTimeSearches,
    nights,
    perNight: nights === 0 ? 0 : Math.round((searches / nights) * 10) / 10,
  });

  const focusDate = nextOccurrence(await deps.today(venueId, now), weekday);
  const searched = busiestPartySizes(inWindow);
  const sizes = searched.length > 0 ? searched : [clampParty(minParty ?? PREVIEW_PARTY_DEFAULT)];

  const loadedV2 = await deps.getConfigV2(venueId, now);
  if (!loadedV2) return result("closed", 0);
  const draftV2 = buildSeatingDraftV2(loadedV2.config, focusDate, minute);
  if (draftV2.kind === "closed") return result("closed", 0);
  const { blocked, served } = await servedPartiesV2(deps, venueId, draftV2, sizes, now);
  if (blocked) return result("blocked", 0);
  if (served.size === 0) return result("already_offered", 0);
  const searches = inWindow
    .filter((r) => served.has(r.partySize))
    .reduce((sum, r) => sum + r.searches, 0);
  return result("estimated", searches);
}

async function readSearches(params: {
  venueId: string;
  from: string;
  to: string;
}): Promise<SearchRow[]> {
  const groups = await prisma.noSlotSearch.groupBy({
    by: ["date", "requestedMinute", "partySize"],
    where: {
      venueId: params.venueId,
      date: {
        gte: new Date(`${params.from}T00:00:00.000Z`),
        lte: new Date(`${params.to}T00:00:00.000Z`),
      },
    },
    _sum: { searches: true },
  });
  return groups.map((g) => ({
    date: g.date.toISOString().slice(0, 10),
    requestedMinute: g.requestedMinute,
    partySize: g.partySize,
    searches: g._sum?.searches ?? 0,
  }));
}

const liveDeps: WhatIfDeps = {
  async getConfigV2(venueId, now) {
    const stored = await getAvailabilityConfigV2(venueId, now);
    return stored ? { config: stored.config } : null;
  },
  async today(venueId, now) {
    return (await lostDemandReportService.defaultWindow(venueId, now)).to;
  },
  readSearches,
  previewV2: (venueId, body, now) => previewAvailabilityConfigV2({ venueId, body, now }),
};

export const lostDemandWhatIfService = {
  estimate: (params: EstimateParams): Promise<LostDemandWhatIf> =>
    estimateNewSeating(params, liveDeps),
};
