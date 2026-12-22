import type { TFunction } from "i18next";
import {
  blockCoversDate,
  createDayResolverV2,
  expandSectionBlocks,
  firstOccurrenceOnOrAfter,
  resolveDaySummaryV2,
  weekdayIndexOf,
} from "@mbe/availability";
import {
  GUEST_MESSAGE_MAX_LENGTH,
  MAX_CLOSURE_BATCH,
  type AvailabilityBlock,
  type AvailabilityConfigV2,
  type ClosureAction,
  type ClosureAlongsideV2,
  type ClosureDecision,
  type ClosureImpact,
  type ClosureImpactGroup,
  type ClosureImpactKind,
  type ClosureImpactReservation,
  type ClosureTargetV2,
  type DateException,
} from "@mbe/types";
import { addDays } from "../../utils/service-day.js";
import { onlineSeatingLeft } from "./online-seatings.js";

/** Channels a channel block can close. */
export type BookingChannel = "online" | "phone" | "waitlist";

export type CloseWhat =
  | { readonly kind: "venue" }
  | { readonly kind: "service"; readonly serviceId: string }
  /** One floor-plan section: its tables as they are when the block is saved, and as they move. */
  | { readonly kind: "section"; readonly sectionId: string }
  | { readonly kind: "booking"; readonly types: readonly BookingChannel[] };

export type CloseWhen =
  | { readonly kind: "tonight" }
  | { readonly kind: "date"; readonly date: string }
  /** Several picked dates, ascending: stored as one single-date block each (#7981). */
  | { readonly kind: "dates"; readonly dates: readonly string[] }
  | { readonly kind: "range"; readonly from: string; readonly to: string }
  | {
      readonly kind: "repeats";
      readonly weekdays: readonly number[];
      readonly from: string;
      readonly to: string;
    }
  | { readonly kind: "until-reopen"; readonly from: string };

/** Step 1 of the Close dialog (ux.md S6). */
export interface CloseForm {
  readonly what: CloseWhat;
  readonly when: CloseWhen;
  /** Minute of the service day the closure starts; `null` closes all day. */
  readonly fromMinute: number | null;
  readonly staffNote: string;
  readonly guestMessage: string;
}

export type CloseField = "what" | "when" | "guestMessage";

/** What the Manager chose for one impact group. */
export interface GroupChoice {
  readonly action?: ClosureAction;
  readonly acknowledged: boolean;
}
export type ChoiceMap = Readonly<Record<string, GroupChoice>>;
export type OutcomeCounts = Readonly<Record<ClosureAction, number>>;

/** A whole-day closure is stored as 0 to two days of minutes (ADR-029). */
const END_OF_SERVICE_DAY = 2880;
const URGENT_WITHIN_MINUTES = 6 * 60;
const MINUTES_PER_DAY = 1440;

interface Span {
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly weekdays?: readonly number[];
}

function spanOf(when: CloseWhen, today: string): Span {
  switch (when.kind) {
    case "tonight":
      return { startsOn: today, endsOn: today };
    case "date":
      return { startsOn: when.date, endsOn: when.date };
    case "dates":
      return { startsOn: when.dates[0] ?? "", endsOn: when.dates.at(-1) ?? "" };
    case "range":
      return { startsOn: when.from, endsOn: when.to };
    case "repeats":
      return { startsOn: when.from, endsOn: when.to, weekdays: when.weekdays };
    case "until-reopen":
      return { startsOn: when.from, endsOn: null };
  }
}

function whatIsComplete(what: CloseWhat): boolean {
  if (what.kind === "service") return what.serviceId !== "";
  if (what.kind === "section") return what.sectionId !== "";
  if (what.kind === "booking") return what.types.length > 0;
  return true;
}

/** Whether `when` has enough to save: the same rule `validateClose` gates Next with. */
export function whenIsComplete(when: CloseWhen, today: string): boolean {
  if (when.kind === "dates") return when.dates.length <= MAX_CLOSURE_BATCH && when.dates.length > 0;
  const span = spanOf(when, today);
  if (span.startsOn === "") return false;
  if (span.endsOn !== null && (span.endsOn === "" || span.endsOn < span.startsOn)) return false;
  return guestDateOf(when, today) !== null;
}

/** The first field that blocks Next, or `null` when the form can be sent. */
export function validateClose(form: CloseForm, today: string): CloseField | null {
  if (!whatIsComplete(form.what)) return "what";
  if (!whenIsComplete(form.when, today)) return "when";
  if (form.guestMessage.trim().length > GUEST_MESSAGE_MAX_LENGTH) return "guestMessage";
  return null;
}

export const closeFieldId = (field: CloseField) => `close-field-${field}`;

export const closeWhenId = (when: CloseWhen, days: boolean) =>
  (when.kind === "repeats" && when.from !== "" && when.to >= when.from) === days
    ? closeFieldId("when")
    : undefined;

export function focusCloseField(field: CloseField) {
  const target = document.getElementById(closeFieldId(field));
  (target?.querySelector("input") ?? target)?.focus();
}

export const stepTwoNoteId = "close-step-two-note";

export function stepTwoNote(ready: boolean, t: TFunction): string {
  const irreversible = t("availability.close.step2.irreversible");
  return ready ? irreversible : `${t("availability.close.step2.blocked")} ${irreversible}`;
}

type SectionMembership = ReadonlyMap<string, readonly string[]>;

/** Builds a V2 `AvailabilityBlock` for the Close form, or `null` while incomplete. */
export function buildCloseBlock(
  form: CloseForm,
  id: string,
  today: string,
  membership: SectionMembership = new Map(),
  source: AvailabilityBlock["source"] = "manual"
): AvailabilityBlock | null {
  if (validateClose(form, today) !== null || form.when.kind === "dates") return null;
  const span = spanOf(form.when, today);
  const note = form.staffNote.trim();
  const message = form.guestMessage.trim();
  const base = {
    id,
    startsOn: span.startsOn,
    endsOn: span.endsOn,
    repeatWeekdays: span.weekdays ? [...span.weekdays] : [],
    excludedDates: [],
    window:
      form.fromMinute === null
        ? null
        : { version: 1 as const, from: form.fromMinute, to: END_OF_SERVICE_DAY },
    source,
    ...(note ? { staffNote: note } : {}),
    ...(message ? { guestMessage: message } : {}),
  };
  const block: AvailabilityBlock =
    form.what.kind === "venue"
      ? { ...base, targetKind: "venue" }
      : form.what.kind === "service"
        ? { ...base, targetKind: "service", venueServiceId: form.what.serviceId }
        : form.what.kind === "section"
          ? { ...base, targetKind: "section", sectionId: form.what.sectionId }
          : { ...base, targetKind: "channel", channels: [...form.what.types] };
  return expandSectionBlocks([block], membership)[0] ?? block;
}

/** Builds V2 `AvailabilityBlock`s (one per date for `dates` mode), in date order. */
export function buildCloseBlocks(
  form: CloseForm,
  idFor: (date: string) => string,
  today: string,
  membership: SectionMembership = new Map()
): readonly AvailabilityBlock[] {
  if (form.when.kind !== "dates") {
    const block = buildCloseBlock(form, idFor(firstDateOf(form.when, today)), today, membership);
    return block ? [block] : [];
  }
  return form.when.dates.flatMap((date) => {
    const block = buildCloseBlock(
      { ...form, when: { kind: "date", date } },
      idFor(date),
      today,
      membership
    );
    return block ? [block] : [];
  });
}

export function blockTarget(block: AvailabilityBlock): ClosureTargetV2 {
  return { kind: "block", block };
}

export function toggleDate(dates: readonly string[], date: string): readonly string[] {
  return dates.includes(date) ? dates.filter((d) => d !== date) : [...dates, date].sort();
}

const HALF_HOUR = 30;
const CLOSED_DATES_SCAN_DAYS = 366;

interface ClosureSpan {
  readonly startsOn: string;
  readonly endsOn?: string | null;
  readonly repeatWeekdays?: readonly number[];
}

export function firstDateOf(when: CloseWhen, today: string): string {
  return spanOf(when, today).startsOn;
}

export function guestDateOf(when: CloseWhen, today: string): string | null {
  const { startsOn, endsOn, weekdays } = spanOf(when, today);
  if (!weekdays || !startsOn) return startsOn;
  const repeat = { version: 1 as const, weekdays: [...weekdays] };
  return firstOccurrenceOnOrAfter({ startsOn, endsOn, repeat }, startsOn);
}

export function closedDates(closure: ClosureSpan): readonly string[] {
  const repeat =
    closure.repeatWeekdays && closure.repeatWeekdays.length > 0
      ? { version: 1 as const, weekdays: [...closure.repeatWeekdays] }
      : null;
  const first = firstOccurrenceOnOrAfter({ ...closure, repeat }, closure.startsOn);
  if (first === null) return [];
  const last = closure.endsOn ?? addDays(first, CLOSED_DATES_SCAN_DAYS);
  const dates: string[] = [];
  for (let date = first, n = 0; date <= last && n <= CLOSED_DATES_SCAN_DAYS; n += 1) {
    if (!repeat || repeat.weekdays.includes(weekdayIndexOf(date))) {
      dates.push(date);
    }
    date = addDays(date, 1);
  }
  return dates;
}

/** First date of `closure` that carries a live `different_hours` exception, or `null`. */
export function replacedSpecialDate(
  exceptions: readonly DateException[],
  closure: ClosureSpan
): string | null {
  const replaced = closedDates(closure).find((date) =>
    exceptions.some(
      (ex) =>
        !ex.deletedAt && ex.kind === "different_hours" && ex.startsOn <= date && ex.endsOn >= date
    )
  );
  return replaced ?? null;
}

const lastCloseOf = (services: readonly { readonly closesAt: number }[]): number =>
  services.reduce((max, s) => Math.max(max, s.closesAt), 0);

function distinctDays(config: AvailabilityConfigV2, dates: readonly string[]): readonly string[] {
  const kinds = new Map<string, string>();
  for (const date of dates) {
    const exIds = config.dateExceptions
      .filter((e) => !e.deletedAt && e.startsOn <= date && (e.endsOn ?? date) >= date)
      .map((e) => e.id);
    const blkIds = config.availabilityBlocks
      .filter((b) => !b.deletedAt && blockCoversDate(b, date))
      .map((b) => b.id);
    kinds.set(`${weekdayIndexOf(date)}:${exIds.join()}|${blkIds.join()}`, date);
  }
  return [...kinds.values()];
}

const floorToHalfHour = (minute: number): number => minute - (minute % HALF_HOUR);

function servicesOn(config: AvailabilityConfigV2, timezone: string, dates: readonly string[]) {
  const sample = distinctDays(config, dates);
  if (sample.length === 0) return [];
  const resolve = createDayResolverV2({ timezone, config });
  return sample.flatMap((date) => resolve(date).services);
}

export function startMinutes(
  config: AvailabilityConfigV2,
  timezone: string,
  dates: readonly string[],
  keep: number | null,
  nowMinute?: number
): readonly number[] {
  const services = servicesOn(config, timezone, dates);
  const hasHours = services.length > 0;
  const firstOpen = services.reduce((min, s) => Math.min(min, s.opensAt), MINUTES_PER_DAY);
  const opening = hasHours ? floorToHalfHour(firstOpen) : 0;
  const afterNow = nowMinute === undefined ? 0 : floorToHalfHour(nowMinute) + HALF_HOUR;
  const stop = Math.min(hasHours ? lastCloseOf(services) : MINUTES_PER_DAY, END_OF_SERVICE_DAY);
  const options: number[] = [];
  for (let m = Math.max(opening, afterNow); m < stop; m += HALF_HOUR) {
    options.push(m);
  }
  return keep !== null && !options.includes(keep)
    ? [...options, keep].sort((a, b) => a - b)
    : options;
}

function overnightFloor(
  config: AvailabilityConfigV2,
  timezone: string,
  dates: readonly string[]
): number {
  const services = servicesOn(config, timezone, dates);
  if (lastCloseOf(services) <= MINUTES_PER_DAY) return 0;
  return floorToHalfHour(services.reduce((min, s) => Math.min(min, s.opensAt), MINUTES_PER_DAY));
}

export function settleStartMinute(
  prev: CloseForm,
  next: CloseForm,
  config: AvailabilityConfigV2,
  timezone: string,
  today: string
): CloseForm {
  if (next.when === prev.when || next.fromMinute === null) return next;
  if (!whenIsComplete(next.when, today)) return next;
  const { startsOn, endsOn, weekdays } = spanOf(next.when, today);
  const dates =
    next.when.kind === "dates"
      ? next.when.dates
      : closedDates({ startsOn, endsOn, repeatWeekdays: weekdays });
  return next.fromMinute < overnightFloor(config, timezone, dates)
    ? { ...next, fromMinute: null }
    : next;
}

export function willHaveStepTwo(
  groups: readonly ClosureImpactGroup[],
  givenBack: ClosureImpact["givenBack"]
): boolean {
  return groups.length > 0 || Boolean(givenBack);
}

function whatOf(block: AvailabilityBlock): CloseWhat {
  if (block.targetKind === "service") return { kind: "service", serviceId: block.venueServiceId };
  if (block.targetKind === "section") return { kind: "section", sectionId: block.sectionId };
  if (block.targetKind === "channel") return { kind: "booking", types: [...block.channels] };
  return { kind: "venue" };
}

export function isEditableClosure(block: AvailabilityBlock): boolean {
  return (
    (block.repeatWeekdays?.length ?? 0) === 0 &&
    block.targetKind !== "table" &&
    (block.window == null || block.window.to === END_OF_SERVICE_DAY)
  );
}

export function closureForm(block: AvailabilityBlock): CloseForm {
  const when: CloseWhen =
    block.endsOn == null
      ? { kind: "until-reopen", from: block.startsOn }
      : block.endsOn === block.startsOn
        ? { kind: "date", date: block.startsOn }
        : { kind: "range", from: block.startsOn, to: block.endsOn };
  return {
    what: whatOf(block),
    when,
    fromMinute: block.window?.from ?? null,
    staffNote: block.staffNote ?? "",
    guestMessage: block.guestMessage ?? "",
  };
}

export function editAlongside(block: AvailabilityBlock): ClosureAlongsideV2 {
  return {
    upsertExceptions: [],
    removeExceptions: [],
    upsertBlocks: [],
    removeBlocks: [block.id],
    replaces: { kind: "block", block },
  };
}

export function sameRequest(a: CloseForm, b: CloseForm): boolean {
  const key = (f: CloseForm) => JSON.stringify([f.what, f.when, f.fromMinute]);
  return key(a) === key(b);
}

export function actionsFor(kind: ClosureImpactKind): readonly ClosureAction[] {
  return kind === "shortened"
    ? ["cancel", "move", "keep_notify", "keep_silent"]
    : ["cancel", "keep_notify", "keep_silent"];
}

export function unmovable(group: ClosureImpactGroup): ClosureImpactReservation[] {
  return group.reservations.filter((r) => r.proposedStart === null);
}

export function decisionsReady(groups: readonly ClosureImpactGroup[], choices: ChoiceMap): boolean {
  return groups.every((g) => {
    const choice = choices[g.groupKey];
    if (choice?.action === "move" && unmovable(g).length > 0) return false;
    return choice?.action !== undefined && (choice.action !== "keep_silent" || choice.acknowledged);
  });
}

export function withoutChoicesFor(
  groups: readonly ClosureImpactGroup[],
  choices: ChoiceMap,
  reservationIds: readonly string[]
): ChoiceMap {
  const ids = new Set(reservationIds);
  const dropped = new Set(
    groups.filter((g) => g.reservations.some((r) => ids.has(r.id))).map((g) => g.groupKey)
  );
  return Object.fromEntries(Object.entries(choices).filter(([key]) => !dropped.has(key)));
}

export function toDecisions(
  groups: readonly ClosureImpactGroup[],
  choices: ChoiceMap
): ClosureDecision[] {
  return groups.flatMap((g) => {
    const action = choices[g.groupKey]?.action;
    if (action === undefined) return [];
    const reservationIds = g.reservations.map((r) => r.id);
    return [
      action === "keep_silent"
        ? { groupKey: g.groupKey, action, acknowledged: true, reservationIds }
        : { groupKey: g.groupKey, action, reservationIds },
    ];
  });
}

export function outcomeCounts(
  groups: readonly ClosureImpactGroup[],
  choices: ChoiceMap
): OutcomeCounts {
  const counts: Record<ClosureAction, number> = {
    cancel: 0,
    move: 0,
    keep_notify: 0,
    keep_silent: 0,
  };
  for (const g of groups) {
    const action = choices[g.groupKey]?.action;
    if (action !== undefined) counts[action] += g.reservations.length;
  }
  return counts;
}

export function isUrgent(
  closure: {
    readonly startsOn: string;
    readonly endsOn?: string | null;
    readonly repeatWeekdays?: readonly number[];
    readonly fromMinute: number | null;
  },
  today: string,
  nowMinute: number
): boolean {
  const repeat =
    closure.repeatWeekdays && closure.repeatWeekdays.length > 0
      ? { version: 1 as const, weekdays: [...closure.repeatWeekdays] }
      : null;
  const startsOn = firstOccurrenceOnOrAfter({ ...closure, repeat }, today);
  if (startsOn === null) return false;
  if (startsOn > addDays(today, 1)) return false;
  const startMinute = (startsOn === today ? 0 : MINUTES_PER_DAY) + (closure.fromMinute ?? 0);
  return startMinute - nowMinute <= URGENT_WITHIN_MINUTES;
}

export function isPauseInForce(
  block: AvailabilityBlock,
  config: AvailabilityConfigV2,
  timezone: string,
  today: string,
  nowMinute: number
): boolean {
  if (!block.window || block.window.from <= nowMinute) return true;
  const yesterdayMinute = nowMinute + MINUTES_PER_DAY;
  if (
    block.startsOn < today &&
    block.window.from <= yesterdayMinute &&
    yesterdayMinute <
      lastCloseOf(resolveDaySummaryV2({ timezone, config }, addDays(today, -1)).services)
  ) {
    return true;
  }
  const isWindowedOnlineBlock = (b: AvailabilityBlock) =>
    !b.deletedAt && b.targetKind === "channel" && b.channels.includes("online") && b.window != null;
  const without: AvailabilityConfigV2 = {
    ...config,
    availabilityBlocks: config.availabilityBlocks.filter((b) => !isWindowedOnlineBlock(b)),
  };
  return (
    onlineSeatingLeft(without, timezone, today, nowMinute) &&
    !onlineSeatingLeft(config, timezone, today, nowMinute)
  );
}

/** Online pauses that have started and not ended: open-ended, or marked by the Pause dialog. */
export function onlinePausesOn(config: AvailabilityConfigV2, today: string): AvailabilityBlock[] {
  return config.availabilityBlocks.filter(
    (b) =>
      !b.deletedAt &&
      b.targetKind === "channel" &&
      b.channels.includes("online") &&
      b.startsOn <= today &&
      (b.endsOn === null ||
        b.endsOn === undefined ||
        (b.source === "pause" && b.endsOn >= today)) &&
      (b.repeatWeekdays?.length ?? 0) === 0
  );
}

/** The online pause the banner and pill show, with its Resume action. */
export function shownOnlinePause(
  config: AvailabilityConfigV2,
  timezone: string,
  today: string,
  nowMinute: number
): AvailabilityBlock | null {
  const pauses = onlinePausesOn(config, today);
  const earliest = [...pauses].sort((a, b) => (a.window?.from ?? 0) - (b.window?.from ?? 0))[0];
  return (
    pauses.find((b) => isPauseInForce(b, config, timezone, today, nowMinute)) ?? earliest ?? null
  );
}
