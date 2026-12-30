/**
 * The only place an Availability address is built or read (availability-hub architecture.md
 * "Address module"). Callers name a target; this module decides the address.
 *
 * The hub is the index; booking rules and History are pages of their own at `booking-rules` and
 * `history`, and so is regular hours at `hours`. Until the item
 * that builds any other view lands, its target resolves to the tab of today's page that does the
 * same job, so no link leads to a missing view. Today's page is mounted at `calendar`.
 * The item that builds a view gives its target its own path in `availabilityPath`; old addresses
 * follow by themselves, because `legacyRedirect` builds its answer with `availabilityPath`.
 */

const ROUTE = "/availability";
/** Where today's page is mounted until the calendar page replaces it (breakdown D5.3). */
const TODAYS_PAGE = `${ROUTE}/calendar`;

/**
 * Whether a pathname is today's page, which mounts its own blocked-undo dialog until D5.3.
 * In any case, as the router matches it.
 */
export const isTodaysPage = (pathname: string): boolean =>
  pathname.replace(/\/+$/, "").toLowerCase() === TODAYS_PAGE;

/**
 * What the Close dialog opens on, as `?close=` names it. `venue` opens it on the whole venue with
 * the date still to be asked (the hub's "Close the venue or part of it").
 */
export type CloseTarget =
  | { readonly kind: "venue" }
  | { readonly kind: "tonight" }
  | { readonly kind: "date"; readonly date: string }
  | { readonly kind: "range"; readonly from: string; readonly to: string }
  | { readonly kind: "dates"; readonly dates: readonly string[] }
  | { readonly kind: "section"; readonly sectionId: string };

type AvailabilityView =
  | { readonly view: "hub" }
  | { readonly view: "schedules"; readonly schedule?: string; readonly compare?: boolean }
  | {
      readonly view: "exceptions";
      readonly useSchedule?: string;
      /** Opens special hours for this date with a seating at this clock time added. */
      readonly seating?: { readonly date: string; readonly time: string };
    }
  | { readonly view: "blocks" }
  | { readonly view: "hours"; readonly service?: string }
  | { readonly view: "seasonal"; readonly screen?: "compare" }
  /** `copy` is the set a new one starts as a copy of (`?copy=`); `?from=` is only ever `setup`. */
  | { readonly view: "seasonal"; readonly screen: "new"; readonly copy?: string }
  | { readonly view: "seasonal"; readonly screen: "edit"; readonly scheduleId: string }
  | { readonly view: "specialDates" }
  | { readonly view: "closures" }
  | {
      readonly view: "calendar";
      readonly calendarView?: "month" | "week";
      readonly date?: string;
    }
  | { readonly view: "bookingRules" }
  | { readonly view: "history" }
  /** The floor plans ("Where guests sit"); `floorPlanId` opens one plan's editor. */
  | { readonly view: "floorPlans"; readonly floorPlanId?: string }
  /** Explain this day: `date` and `partySize` ride in the address so the page can be shared. */
  | { readonly view: "explain"; readonly date?: string; readonly partySize?: number }
  /** Walk one request through the eight gates; the whole request rides in the address. */
  | {
      readonly view: "walk";
      readonly date?: string;
      readonly time?: string;
      readonly partySize?: number;
      readonly channel?: WalkChannel;
    }
  | { readonly view: "map" };

/** The channels a walk replays: the guest's online booking or a staff phone booking. */
export type WalkChannel = "online" | "phone";

/** A view, plus the dialog to open over it and whether the visit came from the Availability map. */
export type AvailabilityTarget = AvailabilityView & {
  readonly close?: CloseTarget;
  readonly pause?: boolean;
  readonly from?: "setup";
};

/** The tabs of today's page, as `?tab=` names them. */
export const AVAILABILITY_TABS = ["calendar", "special", "schedules"] as const;
export type AvailabilityTab = (typeof AVAILABILITY_TABS)[number];

/**
 * How today's page is opened: the search params it reads on mount. `closeSection` is an old
 * address only, read by `legacyRedirect`; no address is built with it.
 */
export interface AvailabilityEntry {
  readonly tab?: AvailabilityTab;
  readonly closeSection?: string;
  /** Opens the schedule editor on Schedules, seeded from the regular week (Add a schedule…). */
  readonly action?: "addSchedule";
  /** Opens that day's drawer on the calendar (`YYYY-MM-DD`, a real day). */
  readonly date?: string;
  readonly from?: "setup";
}

// Checked by hand, not with a schema library: the sidebar imports this module, so it loads with
// the app shell.
const isTab = (value: string | null): value is AvailabilityTab =>
  AVAILABILITY_TABS.some((tab) => tab === value);

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

const isDate = (value: string): boolean => {
  if (!DATE_SHAPE.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  // A day past the month's end parses and rolls over, so the date must read back unchanged.
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
};

/**
 * The valid entry in a query string; anything invalid or unknown is ignored, never an error.
 * Each field is parsed on its own: a bad value drops that field, never the others.
 */
export function parseAvailabilityEntry(search: string | URLSearchParams): AvailabilityEntry {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const tab = params.get("tab");
  const closeSection = params.get("closeSection");
  const date = params.get("date");
  return {
    ...(isTab(tab) && { tab }),
    ...(closeSection && { closeSection }),
    ...(params.get("action") === "addSchedule" && { action: "addSchedule" as const }),
    ...(date !== null && isDate(date) && { date }),
    ...(params.get("from") === "setup" && { from: "setup" as const }),
  };
}

/**
 * The tab of today's page that does a view's job; none for the views it lands on by itself, and
 * none for booking rules and History, which have their own paths.
 */
const PAGE_TAB: Readonly<Record<AvailabilityView["view"], AvailabilityTab | undefined>> = {
  hub: undefined,
  schedules: undefined,
  exceptions: undefined,
  blocks: undefined,
  hours: undefined,
  seasonal: "schedules",
  specialDates: undefined,
  closures: undefined,
  calendar: "calendar",
  bookingRules: undefined,
  history: undefined,
  floorPlans: undefined,
  explain: undefined,
  walk: undefined,
  map: undefined,
};

/** Booking rules, a page of its own. */
const BOOKING_RULES = `${ROUTE}/booking-rules`;
/** Regular hours, a page of its own (`?service=` names the service to open). */
const HOURS = `${ROUTE}/hours`;

/** The service `?service=` names on regular hours, or `null`. */
export const readHoursService = (location: { readonly search: string }): string | null =>
  new URLSearchParams(location.search).get("service") || null;

/** History, a page of its own. */
const HISTORY = `${ROUTE}/history`;

/** The Seasonal hours list, its editor at `new` and `:scheduleId`. Compare services at `compare` (E4.7). */
const SEASONAL = `${ROUTE}/seasonal`;

/** The floor plans, a page of its own; a plan's editor at `:id`. Managers only (#9944 S3). */
const FLOOR_PLANS = `${ROUTE}/floor-plans`;

/** Special dates and holidays, a page of its own (#9944 S2c). */
const SPECIAL_DATES = `${ROUTE}/special-dates`;

/** Closures and pauses, a page of its own. */
const CLOSURES = `${ROUTE}/closures`;

/** Explain this day, a page of its own. */
const EXPLAIN = `${ROUTE}/explain`;
/** The party Explain this day starts with, and the largest the trace accepts (`TRACE_PARTY_MAX`). */
const EXPLAIN_DEFAULT_PARTY = 2;
export const EXPLAIN_PARTY_MAX = 20;

/**
 * The date and party size an Explain this day address names. A date that is not a real day is
 * `null` (the page then asks); a party outside 1 to 20 reads as the default.
 */
export function readExplainAddress(location: { readonly search: string }): {
  readonly date: string | null;
  readonly partySize: number;
} {
  const params = new URLSearchParams(location.search);
  const date = params.get("date");
  const party = Number(params.get("partySize"));
  const valid = Number.isInteger(party) && party >= 1 && party <= EXPLAIN_PARTY_MAX;
  return {
    date: date !== null && isDate(date) ? date : null,
    partySize: valid ? party : EXPLAIN_DEFAULT_PARTY,
  };
}

/** The gate walkthrough, inside Explain (ADR-043). */
const WALK = `${EXPLAIN}/walk`;
const WALK_DEFAULT_TIME = "19:00";
const WALK_TIME_SHAPE = /^(\d{1,2}):(\d{2})$/;
/** Latest start hour a walk may name; a service past midnight belongs to the day it opens on. */
const WALK_TIME_MAX_HOUR = 29;

/** `HH:mm` zero-padded when the text is a clock time the walk accepts, else `null`. */
const walkTime = (value: string | null): string | null => {
  const match = value === null ? null : WALK_TIME_SHAPE.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > WALK_TIME_MAX_HOUR || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${match[2]}`;
};

const shiftHours = (time: string, by: number): string =>
  `${String(Number(time.slice(0, 2)) + by).padStart(2, "0")}${time.slice(2)}`;

/** A walk's time on the clock: "24:30" is 00:30 the next day. */
export function walkClock(time: string): { readonly clock: string; readonly nextDay: boolean } {
  const nextDay = Number(time.slice(0, 2)) >= 24;
  return { clock: nextDay ? shiftHours(time, -24) : time, nextDay };
}

/** The walk time for a clock time picked while `current` is shown: past midnight, it stays that night. */
export function pickWalkTime(clock: string, current: string): string {
  return walkClock(current).nextDay ? (walkTime(shiftHours(clock, 24)) ?? clock) : clock;
}

/** The walk for one Explain row: that date, the row's time (a service-day minute), party and channel. */
export function walkPathForTime(request: {
  readonly date: string;
  readonly minute: number;
  readonly partySize: number;
  readonly channel: WalkChannel;
}): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const { date, minute, partySize, channel } = request;
  return availabilityPath({
    view: "walk",
    date,
    time: `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`,
    partySize,
    channel,
  });
}

const SEATING_DATE_PARAM = "seatingDate";
const SEATING_TIME_PARAM = "seatingTime";

/** The seating an Exceptions address asks to add, its time in minutes; `null` when it names none. */
export function readSeatingRequest(
  params: URLSearchParams
): { readonly date: string; readonly minute: number } | null {
  const date = params.get(SEATING_DATE_PARAM);
  const time = walkTime(params.get(SEATING_TIME_PARAM));
  if (!date || !isDate(date) || !time) return null;
  return { date, minute: Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) };
}

/** The same params without the seating they asked for, so it is asked once. */
export function withoutSeatingRequest(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete(SEATING_DATE_PARAM);
  next.delete(SEATING_TIME_PARAM);
  return next;
}

/**
 * The request a walk address names. Each field is read on its own: a date that is not a real day
 * is `null` (the page uses today), anything else invalid reads as its default.
 */
export function readWalkAddress(location: { readonly search: string }): {
  readonly date: string | null;
  readonly time: string;
  readonly partySize: number;
  readonly channel: WalkChannel;
} {
  const params = new URLSearchParams(location.search);
  const explain = readExplainAddress(location);
  return {
    date: explain.date,
    time: walkTime(params.get("time")) ?? WALK_DEFAULT_TIME,
    partySize: explain.partySize,
    channel: params.get("channel") === "phone" ? "phone" : "online",
  };
}

/**
 * The views with a path of their own: the hub, booking rules, History, regular hours, and Closures
 * and pauses. The Availability map is retired (#10032): the rail in the sidebar shows the same
 * tree, so its target lands on the hub, and `/availability/map` redirects there.
 */
const OWN_PATHS: Readonly<Partial<Record<AvailabilityView["view"], string>>> = {
  hub: ROUTE,
  schedules: `${ROUTE}/schedules`,
  exceptions: `${ROUTE}/exceptions`,
  blocks: `${ROUTE}/blocks`,
  hours: HOURS,
  bookingRules: BOOKING_RULES,
  history: HISTORY,
  closures: CLOSURES,
  specialDates: SPECIAL_DATES,
  explain: EXPLAIN,
  walk: WALK,
  map: ROUTE,
};

// `:` and `,` are legal in a query, so the close target stays readable in the address bar.
const queryOf = (params: URLSearchParams): string =>
  params.toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",");

const withSearch = (path: string, params: URLSearchParams): string => {
  const query = queryOf(params);
  return query ? `${path}?${query}` : path;
};

const SECTION_PREFIX = "section:";
const DATES_PREFIX = "dates:";
const RANGE_SEPARATOR = "..";

/** `?close=` for a target: the inverse of `parseCloseTarget`. */
function closeParam(target: CloseTarget): string {
  switch (target.kind) {
    case "venue":
    case "tonight":
      return target.kind;
    case "date":
      return target.date;
    case "range":
      return `${target.from}${RANGE_SEPARATOR}${target.to}`;
    case "dates":
      return `${DATES_PREFIX}${target.dates.join(",")}`;
    case "section":
      return `${SECTION_PREFIX}${target.sectionId}`;
  }
}

/** One dialog over a view: a close target, or else the pause flag. */
type DialogRequest = { readonly close: CloseTarget } | { readonly pause: true } | null;

function setDialog(params: URLSearchParams, dialog: DialogRequest): void {
  params.delete("close");
  params.delete("pause");
  if (dialog && "close" in dialog) params.set("close", closeParam(dialog.close));
  else if (dialog) params.set("pause", "1");
}

/** The dialog and the Availability map flag every view carries, in that order, last in the query. */
function setOverlay(params: URLSearchParams, target: AvailabilityTarget): void {
  setDialog(params, target.close ? { close: target.close } : target.pause ? { pause: true } : null);
  if (target.from) params.set("from", target.from);
}

/** The floor plan list, or one plan's editor; `undefined` for any other view. */
function floorPlansPath(target: AvailabilityTarget): string | undefined {
  if (target.view !== "floorPlans") return undefined;
  return target.floorPlanId
    ? `${FLOOR_PLANS}/${encodeURIComponent(target.floorPlanId)}`
    : FLOOR_PLANS;
}

/** The Seasonal hours list, its editor and Compare services; `undefined` for any other view. */
function seasonalPath(target: AvailabilityTarget): string | undefined {
  if (target.view !== "seasonal") return undefined;
  if (!target.screen) return SEASONAL;
  if (target.screen === "edit") return `${SEASONAL}/${encodeURIComponent(target.scheduleId)}`;
  return `${SEASONAL}/${target.screen}`;
}

/**
 * The address for a target, so no caller hand-writes a path or a query string.
 *
 * The layout hosts the Close and Pause dialogs over any view (C2.4), so every address carries
 * them. A calendar date opens that day's drawer on today's page; a date that is not a real day is
 * dropped. Regular hours carries the service it opens. A named schedule or calendar view is
 * dropped until the view that reads it lands.
 */
export function availabilityPath(target: AvailabilityTarget): string {
  const params = new URLSearchParams();
  const ownPath = seasonalPath(target) ?? floorPlansPath(target) ?? OWN_PATHS[target.view];
  if (ownPath) {
    if (target.view === "hours" && target.service) params.set("service", target.service);
    if (target.view === "exceptions" && target.seating && isDate(target.seating.date)) {
      params.set(SEATING_DATE_PARAM, target.seating.date);
      params.set(SEATING_TIME_PARAM, target.seating.time);
    }
    if (target.view === "seasonal" && target.screen === "new" && target.copy) {
      params.set("copy", target.copy);
    }
    if (target.view === "explain" || target.view === "walk") {
      if (target.date && isDate(target.date)) params.set("date", target.date);
      if (target.partySize) params.set("partySize", String(target.partySize));
    }
    if (target.view === "walk") {
      const time = walkTime(target.time ?? null);
      if (time) params.set("time", time);
      if (target.channel) params.set("channel", target.channel);
    }
    setOverlay(params, target);
    return withSearch(ownPath, params);
  }
  // A date names the calendar by itself (today's page opens Calendar for it), so it needs no tab.
  const date =
    target.view === "calendar" && target.date && isDate(target.date) ? target.date : null;
  const tab = PAGE_TAB[target.view];
  if (tab && !date) params.set("tab", tab);
  if (date) params.set("date", date);
  setOverlay(params, target);
  return withSearch(TODAYS_PAGE, params);
}

/**
 * The same search with `dialog` open in place of any dialog it named, every other param kept;
 * `null` removes both. The layout's `openClose`, `openPause` and its close use it.
 */
export function dialogSearch(search: string, dialog: DialogRequest): string {
  const params = new URLSearchParams(search);
  setDialog(params, dialog);
  const query = queryOf(params);
  return query ? `?${query}` : "";
}

const MAX_CLOSE_DATES = 20;

/**
 * Several dates, each once and in order (dates in this shape sort as text); one date left is that
 * date, so the dialog opens on "One date" rather than a list of one.
 */
function parseDates(listed: readonly string[]): CloseTarget | null {
  if (listed.length > MAX_CLOSE_DATES || !listed.every(isDate)) return null;
  const dates = [...new Set(listed)].sort();
  return dates.length === 1 ? { kind: "date", date: dates[0]! } : { kind: "dates", dates };
}

/** `<from>..<to>`; a range of one day is that date. */
function parseRange(value: string): CloseTarget | null {
  const [from, to, ...rest] = value.split(RANGE_SEPARATOR);
  if (from === undefined || to === undefined || rest.length > 0) return null;
  if (!isDate(from) || !isDate(to) || from > to) return null;
  return from === to ? { kind: "date", date: from } : { kind: "range", from, to };
}

function parseCloseTarget(value: string | null): CloseTarget | null {
  if (!value) return null;
  if (value === "venue" || value === "tonight") return { kind: value };
  if (isDate(value)) return { kind: "date", date: value };
  if (value.startsWith(SECTION_PREFIX)) {
    const sectionId = value.slice(SECTION_PREFIX.length);
    return sectionId ? { kind: "section", sectionId } : null;
  }
  if (value.startsWith(DATES_PREFIX))
    return parseDates(value.slice(DATES_PREFIX.length).split(","));
  return parseRange(value);
}

/** What an address asks for beyond its view: a dialog to open, and the Availability map back link. */
export interface AvailabilityAddress {
  /** `null` when there is no close target, or it does not parse: no dialog. */
  readonly close: CloseTarget | null;
  readonly pause: boolean;
  readonly from: "setup" | null;
}

/** Reads `?close=`, `?pause=1` and `?from=setup`. A field that does not parse is dropped, never an error. */
export function readAvailabilityAddress(location: {
  readonly search: string;
}): AvailabilityAddress {
  const params = new URLSearchParams(location.search);
  return {
    close: parseCloseTarget(params.get("close")),
    pause: params.get("pause") === "1",
    from: params.get("from") === "setup" ? "setup" : null,
  };
}

/** architecture.md "Old addresses": the view each tab of today's page became. */
const TAB_VIEW: Readonly<Record<AvailabilityTab, AvailabilityView>> = {
  schedules: { view: "hours" },
  calendar: { view: "calendar" },
  special: { view: "specialDates" },
};

/**
 * Where a search on the bare route that holds an old param (`?tab=`, `?action=addSchedule`,
 * `?closeSection=`) goes, with `from=setup` carried; `null` when it holds none.
 *
 * Each old param names a view (architecture.md "Old addresses"), and the answer is wherever
 * `availabilityPath` puts that view today. So it never names a route that is not mounted, and a
 * row reaches its final address in the same change that gives its view a path of its own.
 * `?closeSection=<id>` becomes `?close=section:<id>`, which holds no old param, so the index
 * never redirects its own answer.
 */
export function legacyRedirect(search: string): string | null {
  const entry = parseAvailabilityEntry(search);
  if (!entry.tab && !entry.action && !entry.closeSection) return null;
  const view: AvailabilityView = entry.action
    ? { view: "seasonal", screen: "new" }
    : entry.tab
      ? TAB_VIEW[entry.tab]
      : { view: "hub" };
  return availabilityPath({
    ...view,
    ...(entry.closeSection && {
      close: { kind: "section" as const, sectionId: entry.closeSection },
    }),
    ...(entry.from && { from: entry.from }),
  });
}
