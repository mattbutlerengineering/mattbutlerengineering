import { createHash } from "node:crypto";
import type { z } from "zod";
import { blockCoversDate } from "@mbe/availability";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  ClosureTargetV2,
  DateException,
} from "@mbe/types";
import { AVAILABILITY_PAGE, clockToMinute } from "./gen-agent-availability-tools.js";
import { refusalOf, saveUnsure, unsureFailure, type ApiClient } from "./gen-tool-support.js";

/**
 * The closure tools' pure ADR-041 V2 helpers: dates read in the venue's calendar,
 * which `DateException` or `AvailabilityBlock` a request names, and the words a
 * refusal is passed on in.
 */

export type ClosedException = Extract<DateException, { kind: "closed" }>;
export type DifferentHoursException = Extract<DateException, { kind: "different_hours" }>;
export type DatedException = ClosedException | DifferentHoursException;
export type Impact = Awaited<ReturnType<ApiClient["availability"]["getClosureImpactV2"]>>;

const MS_PER_DAY = 86_400_000;
const MINUTES_IN_DAY = 1440;
/** The reservations API's cap on a closure's dated span (`SCOPE_HORIZON_DAYS`). */
const MAX_CLOSURE_DAYS = 366;
export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** What `reopen_closure` is given as `to` for a block with no end date. */
export const UNTIL_REOPENED = "until reopened";

const UNREADABLE_DATE = "The date can't be read. Use a real date as YYYY-MM-DD.";
/** `reopen_closure`'s last date also takes the open-end literal, so its refusal names it. */
export const UNREADABLE_SPAN_DATE = `The date can't be read. Use a real date as YYYY-MM-DD, or "${UNTIL_REOPENED}" as the last date of a closure with no end.`;
export const CHECK_FAILED =
  "Couldn't check which bookings this would affect. Nothing was changed. Ask the user to try again shortly.";
export const SAVE_UNSURE = saveUnsure("list_closures");
export const NO_REGULAR_HOURS = `That date has no regular hours to build special hours on. ${AVAILABILITY_PAGE}`;
const HOURS_ORDER =
  "Opening, last seating and closing don't fit: the last seating must fall between opening and closing, and closing can't be the same time as opening.";

// ── Dates ───────────────────────────────────────────────────

/** Days since the epoch for a real YYYY-MM-DD date, or undefined for anything else (2026-02-30 included). */
export function dayNumber(date: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const instant = new Date(Date.UTC(year, month - 1, day));
  const reads =
    instant.getUTCFullYear() === year &&
    instant.getUTCMonth() === month - 1 &&
    instant.getUTCDate() === day;
  return reads ? instant.getTime() / MS_PER_DAY : undefined;
}

/**
 * The dates to close: real, after today in the venue's calendar (tonight has
 * its own tool), in order, and no longer than the API allows.
 */
export function checkSpan(
  date: string,
  endDate: string | undefined,
  today: string
): { from: string; to: string } | { error: string } {
  const start = dayNumber(date);
  const end = endDate === undefined ? start : dayNumber(endDate);
  if (start === undefined || end === undefined) return { error: UNREADABLE_DATE };
  const now = dayNumber(today)!;
  if (start < now) {
    return { error: `${date.trim()} is in the past for this venue (today is ${today}).` };
  }
  if (start === now) {
    return {
      error: `Today (${today}) can't be changed here. For tonight use change_tonight_availability; pick a later date for this.`,
    };
  }
  if (end < start) {
    return { error: `The last date (${endDate}) is before the first (${date}).` };
  }
  if (end - start + 1 > MAX_CLOSURE_DAYS) {
    return {
      error: `A closure can cover at most ${MAX_CLOSURE_DAYS} days. Close a shorter stretch, or close until reopened on the Availability page.`,
    };
  }
  return { from: date.trim(), to: (endDate ?? date).trim() };
}

/**
 * `checkSpan` for a change to particular evenings. After midnight, while last night still runs, the
 * chat reads "tonight" as the calendar date, which is the coming evening: a start on that date could
 * mean either night, so it is refused rather than guessed.
 */
export function checkEvenings(
  date: string,
  endDate: string | undefined,
  serviceDay: string,
  calendarDay: string
): ReturnType<typeof checkSpan> {
  if (serviceDay < calendarDay && date.trim() === calendarDay) {
    return {
      error: `It is after midnight and the night of ${serviceDay} is still running. To change that night use change_tonight_availability. To change the evening of ${calendarDay} before then, use the Availability page. Nothing was changed.`,
    };
  }
  return checkSpan(date, endDate, serviceDay);
}

/** Whether a V2 closure target (exception or block) covers `date`. */
function targetCoversDate(target: ClosureTargetV2, date: string): boolean {
  if (target.kind === "exception") {
    const { exception } = target;
    return (
      exception.deletedAt == null &&
      exception.startsOn <= date &&
      (exception.endsOn == null || date <= exception.endsOn)
    );
  }
  return blockCoversDate(target.block, date);
}

const spanRecordOf = (item: { readonly startsOn: string; readonly endsOn?: string | null }) => ({
  startsOn: item.startsOn,
  endsOn: item.endsOn ?? null,
});

/** A rule's dates as the tools state them; `to` is `until reopened` when it has no end, as `reopen_closure` takes it. */
export function spanOf(item: { readonly startsOn: string; readonly endsOn?: string | null }) {
  return { from: item.startsOn, to: item.endsOn ?? UNTIL_REOPENED };
}

export function spanText(item: {
  readonly startsOn: string;
  readonly endsOn?: string | null;
}): string {
  const { startsOn, endsOn } = spanRecordOf(item);
  return endsOn == null ? `from ${startsOn} until reopened` : `from ${startsOn} to ${endsOn}`;
}

export const isLiveDatedException = (exc: DateException): exc is DatedException =>
  exc.deletedAt == null &&
  exc.source !== "tonight" &&
  (exc.kind === "closed" || exc.kind === "different_hours");

export const isLiveManualBlock = (block: AvailabilityBlock): boolean =>
  block.deletedAt == null && block.source !== "tonight";

// ── Words ───────────────────────────────────────────────────

export function serviceName(config: AvailabilityConfigV2, id: string): string {
  return config.venueServices.find((s) => s.id === id)?.name ?? "a service";
}

export function scopeOfTarget(target: ClosureTargetV2, config: AvailabilityConfigV2): string {
  if (target.kind === "exception") return "the whole venue";
  const { block } = target;
  switch (block.targetKind) {
    case "service":
      return serviceName(config, block.venueServiceId);
    case "channel":
      return `${block.channels.join(" and ")} booking`;
    case "section":
    case "table":
      return "some tables";
    default:
      return "the whole venue";
  }
}

export function scopeOfClosedBy(
  rule: {
    readonly targetKind: string;
    readonly venueServiceId?: string | null;
    readonly bookingTypes?: readonly string[] | null;
  },
  config: AvailabilityConfigV2
): string {
  switch (rule.targetKind) {
    case "service":
      return rule.venueServiceId ? serviceName(config, rule.venueServiceId) : "a service";
    case "booking":
    case "channel":
      return `${(rule.bookingTypes ?? []).join(" and ")} booking`;
    case "tables":
    case "section":
    case "table":
      return "some tables";
    default:
      return "the whole venue";
  }
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Bookings that need their own decision: refused here, finished on the page. */
export function affectedResult(impact: Pick<Impact, "reservations" | "covers" | "groups">) {
  const dates = [...new Set(impact.groups.map((g) => g.date))].join(", ");
  return {
    refused: true,
    needsDecisions: true,
    error: `This would affect ${plural(impact.reservations, "booking")} (${plural(impact.covers, "cover")}) on ${dates}, and each one needs a decision (cancel, move or keep). ${AVAILABILITY_PAGE} Nothing was changed.`,
  };
}

/** The `message` of each validation issue a refusal carries, so the model can say why. */
function issueMessages(err: unknown): string[] {
  const issues = (err as { problemDetails?: { issues?: unknown } } | null)?.problemDetails?.issues;
  if (!Array.isArray(issues)) return [];
  return issues
    .map((issue) => (issue as { message?: unknown } | null)?.message)
    .filter((message): message is string => typeof message === "string" && message !== "");
}

/** A refused or failed closure call, in words the model can pass on. `unsure` is the non-API failure. */
export function closureFailure(err: unknown, unsure: string) {
  const refusal = refusalOf(err);
  if (!refusal) return unsureFailure({ error: unsure });
  const base = { refused: true, ...(refusal.code ? { code: refusal.code } : {}) };
  switch (refusal.code ?? (refusal.status === 403 ? "forbidden" : undefined)) {
    case "decision-required":
      return {
        ...base,
        needsDecisions: true,
        error: `Bookings now sit on those dates, and each one needs a decision (cancel, move or keep). ${AVAILABILITY_PAGE} Nothing was changed.`,
      };
    case "version-conflict":
      return {
        ...base,
        error:
          "Availability changed since it was read, so nothing was saved. Ask the user to confirm again.",
      };
    case "closure-exists":
      return { ...base, error: "That closure was already saved. Nothing more was changed." };
    case "forbidden":
      return {
        ...base,
        error: `The user doesn't have permission to do this. Closing or changing dates is for a manager. A manager can make it, or it can be done on the Availability page. Nothing was changed.`,
      };
    default:
      return {
        ...base,
        error: `${[refusal.detail, ...issueMessages(err)].join(" ")} Nothing was changed.`,
      };
  }
}

/**
 * A read or check that failed before any write. Nothing was sent, so it is never
 * `unsure`: a refusal keeps its own words, anything else says `unread`.
 */
export function closureReadFailure(err: unknown, unread: string) {
  return refusalOf(err) ? closureFailure(err, unread) : { error: unread };
}

// ── What a request names ────────────────────────────────────

export const SCOPES = ["whole_venue", "service"] as const;

/** `service` is required exactly when `scope` is `service`, so the confirm bar states what closes. */
export function scopeNeedsService(
  input: { readonly scope: (typeof SCOPES)[number]; readonly service?: string | undefined },
  ctx: z.RefinementCtx
): void {
  if (input.scope === "service" && !input.service) {
    ctx.addIssue({ code: "custom", path: ["service"], message: "scope service needs the service" });
  }
  if (input.scope === "whole_venue" && input.service) {
    ctx.addIssue({
      code: "custom",
      path: ["service"],
      message: "service only applies when scope is service",
    });
  }
}

/** A whole-day closure target (`DateException(closed)` or whole-day `AvailabilityBlock`) covering `serviceId` (or the whole venue) on `date`. */
export function closureOnDay(
  config: AvailabilityConfigV2,
  serviceId: string | undefined,
  date: string
): ClosureTargetV2 | undefined {
  const exc = config.dateExceptions.find(
    (e): e is ClosedException =>
      e.deletedAt == null && e.kind === "closed" && e.startsOn <= date && date <= e.endsOn
  );
  if (exc) return { kind: "exception", exception: exc };

  const block = config.availabilityBlocks.find(
    (b) =>
      b.deletedAt == null &&
      b.window == null &&
      (b.targetKind === "venue" ||
        (b.targetKind === "service" && b.venueServiceId === serviceId)) &&
      blockCoversDate(b, date)
  );
  return block ? { kind: "block", block } : undefined;
}

/**
 * The dates from `from` to `to` that a whole-day closure already shuts `serviceId` on (the whole
 * venue when `serviceId` is undefined), each with the target that does.
 */
export function closedDays(
  config: AvailabilityConfigV2,
  serviceId: string | undefined,
  from: string,
  to: string
): { date: string; target: ClosureTargetV2 }[] {
  const [first, last] = [dayNumber(from)!, dayNumber(to)!]; // `checkSpan` read both
  return Array.from({ length: last - first + 1 }, (_, i) =>
    new Date((first + i) * MS_PER_DAY).toISOString().slice(0, 10)
  ).flatMap((date) => {
    const target = closureOnDay(config, serviceId, date);
    return target ? [{ date, target }] : [];
  });
}

export function hasSpecialHours(config: AvailabilityConfigV2, date: string): boolean {
  return config.dateExceptions.some(
    (e) =>
      e.deletedAt == null &&
      e.kind === "different_hours" &&
      e.services != null &&
      e.startsOn <= date &&
      date <= e.endsOn
  );
}

const targetMatchesScope = (
  target: ClosureTargetV2,
  scope: (typeof SCOPES)[number],
  serviceId?: string
): boolean => {
  if (target.kind === "exception") return scope === "whole_venue";
  const { block } = target;
  return scope === "whole_venue"
    ? block.targetKind === "venue"
    : block.targetKind === "service" && block.venueServiceId === serviceId;
};

const targetSpan = (target: ClosureTargetV2) =>
  target.kind === "exception" ? spanRecordOf(target.exception) : spanRecordOf(target.block);

const targetId = (target: ClosureTargetV2) =>
  target.kind === "exception" ? target.exception.id : target.block.id;

const ONLY_THESE_HERE = "Closures of the whole venue or one service can be reopened here.";

/**
 * The one closure the user confirmed reopening: named by its full span and
 * scope. Any mismatch refuses with the real span, so a request for one day of a
 * longer closure is re-proposed instead of removing days the user never saw.
 */
export function findReopenable(
  config: AvailabilityConfigV2,
  want: {
    readonly from: string;
    readonly to: string | null;
    readonly scope: (typeof SCOPES)[number];
    readonly serviceId?: string | undefined;
  }
): { target: ClosureTargetV2; id: string } | { error: string } {
  const candidates: ClosureTargetV2[] = [
    ...config.dateExceptions
      .filter(isLiveDatedException)
      .map((exception): ClosureTargetV2 => ({ kind: "exception", exception })),
    ...config.availabilityBlocks
      .filter(isLiveManualBlock)
      .map((block): ClosureTargetV2 => ({ kind: "block", block })),
  ];
  const near = candidates.filter((t) => {
    const span = targetSpan(t);
    return (
      span.startsOn === want.from ||
      targetCoversDate(t, want.from) ||
      (want.to !== null && targetCoversDate(t, want.to))
    );
  });
  if (near.length === 0) {
    return { error: `No closure or special hours cover ${want.from}. Check list_closures.` };
  }
  const inScope = near.filter((t) => targetMatchesScope(t, want.scope, want.serviceId));
  if (inScope.length === 0) {
    const have = near
      .map((t) => `${scopeOfTarget(t, config)} ${spanText(targetSpan(t))}`)
      .join("; ");
    return {
      error: `A closure covers those dates, but not for that scope: ${have}. ${ONLY_THESE_HERE} Propose again with its scope and full span, or ${AVAILABILITY_PAGE} Nothing was changed.`,
    };
  }
  const exact = inScope.filter((t) => {
    const span = targetSpan(t);
    return (
      span.startsOn === want.from &&
      (want.to === null ? span.endsOn == null : span.endsOn === want.to)
    );
  });
  if (exact.length === 0) {
    const real = inScope.map((t) => spanText(targetSpan(t))).join("; ");
    return {
      error: `That closure runs ${real}, not ${want.from} to ${want.to ?? UNTIL_REOPENED}. Reopening removes all of it, so propose again with its full span. Nothing was changed.`,
    };
  }
  const closures = exact.filter((t) => t.kind === "block" || t.exception.kind === "closed");
  const named = closures.length > 0 ? closures : exact;
  if (named.length > 1) {
    return {
      error: `More than one closure has that scope and span, so they can't be told apart here. ${AVAILABILITY_PAGE} Nothing was changed.`,
    };
  }
  return reopenableOnly(named[0]!);
}

/** JSON with object keys in sorted order, so equal targets always make the same text. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * A short fingerprint of a V2 closure target as `list_closures` showed it. The model
 * copies it into `reopen_closure`, so the confirmed call names the exact exception or
 * block the Host's conversation read.
 */
export function closureReadToken(target: ClosureTargetV2): string {
  return createHash("sha256").update(stableJson(target)).digest("hex").slice(0, 16);
}

/** What the chat won't reopen: special hours and repeating blocks stay on the Availability page. */
function reopenableOnly(
  target: ClosureTargetV2
): { target: ClosureTargetV2; id: string } | { error: string } {
  if (target.kind === "exception" && target.exception.kind === "different_hours") {
    return {
      error: `Special hours can't be removed from the chat, because removing them can leave bookings without a service and only the page checks for that. ${AVAILABILITY_PAGE} Nothing was changed.`,
    };
  }
  if (target.kind === "block" && target.block.repeatWeekdays.length > 0) {
    return {
      error: `That closure repeats, and reopening it would also remove its skipped dates. ${AVAILABILITY_PAGE} Nothing was changed.`,
    };
  }
  return { target, id: targetId(target) };
}

// ── Hours ───────────────────────────────────────────────────

export interface HoursInput {
  readonly opensAt: string;
  readonly lastSeating: string;
  readonly closesAt: string;
}

/**
 * The hours on the venue's two-day minute scale: a time before opening belongs
 * to the night that began the day before. Closing at the opening time is
 * refused, never read as a 24-hour service.
 */
export function checkHours(
  input: HoursInput
): { opensAt: number; lastSeatingAt: number; closesAt: number } | { error: string } {
  const opensAt = clockToMinute(input.opensAt);
  const closeWall = clockToMinute(input.closesAt);
  const last = clockToMinute(input.lastSeating);
  if (closeWall === opensAt) return { error: HOURS_ORDER };
  const closesAt = closeWall < opensAt ? closeWall + MINUTES_IN_DAY : closeWall;
  const lastSeatingAt = last < opensAt ? last + MINUTES_IN_DAY : last;
  if (lastSeatingAt > closesAt) return { error: HOURS_ORDER };
  return { opensAt, lastSeatingAt, closesAt };
}
