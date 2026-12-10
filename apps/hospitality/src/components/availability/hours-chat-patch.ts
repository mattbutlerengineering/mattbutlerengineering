import type { TFunction } from "i18next";
import { addDays } from "@mbe/availability";
import { formatCalendarDate } from "../../utils/format.js";
import {
  SERVICE_NAME_MAX_LENGTH,
  WEEK_DISPLAY_ORDER,
  effectiveDays,
  emptyService,
  replaceService,
  setServiceDays,
  setServiceTime,
  setSharedDays,
  type QuickSetupDraft,
  type ServiceDraft,
} from "./quick-setup-draft.js";
import { issueMessage, validateDraft } from "./quick-setup-validate.js";

/**
 * The hours patch the availability editors share (Regular hours, Seasonal editor), and the
 * day-name and clock rules the onboarding card's hours patch shares with them. The editor's own
 * `validateDraft` is the gate, so the chat refuses exactly what the form would flag. A service
 * that is merely unfinished is not an error: the next message, or the form, completes it.
 */

/** Stored weekday indexes, 0 = Sunday, named the way the server's patch schema names them. */
const HOURS_DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Issues that only say "not filled in yet". Everything else is a real problem with the hours. */
export const UNFINISHED = new Set([
  "name_required",
  "time_required",
  "days_required",
  "block_days_required",
]);

/** "mon,tue" as stored weekday indexes; `null` when any name is unknown. */
export function parseDays(value: string): number[] | null {
  const names = value.split(",");
  const indexes = names.map((name) =>
    HOURS_DAY_NAMES.indexOf(name as (typeof HOURS_DAY_NAMES)[number])
  );
  return indexes.includes(-1) || names.length === 0 ? null : indexes;
}

/** Days as the patch names them, in the week's display order. */
export const dayNames = (days: readonly number[]): string =>
  WEEK_DISPLAY_ORDER.filter((day) => days.includes(day))
    .map((day) => HOURS_DAY_NAMES[day])
    .join(",");

const SAMPLE_MONDAY = "2026-10-26";

/** A stored weekday index (0 = Sunday) as its name in `locale`. */
export function weekdayLabel(
  weekday: number,
  locale: string,
  style: "long" | "short" = "long"
): string {
  const date = addDays(SAMPLE_MONDAY, WEEK_DISPLAY_ORDER.indexOf(weekday));
  return formatCalendarDate(date, { weekday: style }, locale);
}

export const HOURS_SERVICE_FIELDS = ["service", "opens", "lastSeating", "closes", "days"] as const;

/** What the model may read of the draft: each service, its times and its days. At most 200 chars. */
export function hoursDraftSummary(draft: QuickSetupDraft): string {
  const text = draft.services
    .map((service) => {
      const times = `${service.opens ?? "?"}-${service.closes ?? "?"}`;
      const last = service.lastSeating ? ` last ${service.lastSeating}` : "";
      return `${service.name || "(unnamed)"} ${times}${last} ${dayNames(effectiveDays(draft, service))}`;
    })
    .join("; ");
  return text.slice(0, 200);
}

export interface HoursPatchContext {
  readonly t: TFunction;
  /** An id for a service the patch adds. */
  readonly newId: () => string;
  readonly weekdayName: (weekday: number) => string;
}

type Errors = Record<string, string>;
export type HoursServicePatchResult =
  { ok: true; draft: QuickSetupDraft } | { ok: false; errors: Errors };

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function shapeErrors(fields: Record<string, string>, ctx: HoursPatchContext): Errors {
  const errors: Errors = {};
  for (const key of ["opens", "closes", "lastSeating"] as const) {
    const value = fields[key];
    if (value !== undefined && !CLOCK.test(value)) {
      errors[key] = ctx.t("onboarding.chat.notOffered.time", { value });
    }
  }
  if (fields.days !== undefined && parseDays(fields.days) === null) {
    errors.days = ctx.t("onboarding.chat.notOffered.days", { value: fields.days });
  }
  if (fields.service !== undefined && fields.service.trim().length > SERVICE_NAME_MAX_LENGTH) {
    errors.service = ctx.t("formChat.hours.serviceTooLong", { max: SERVICE_NAME_MAX_LENGTH });
  }
  return errors;
}

/** Nothing entered yet: the one service a new schedule opens on. */
const isBlank = (s: ServiceDraft) =>
  s.name.trim() === "" &&
  s.opens === null &&
  s.lastSeating === null &&
  s.closes === null &&
  s.blocks.length === 0;

/** The service the patch is for, and whether it is new; an error when it cannot be told. */
function targetOf(
  current: QuickSetupDraft,
  fields: Record<string, string>,
  ctx: HoursPatchContext
): { service: ServiceDraft; isNew: boolean } | { error: string } {
  const named = fields.service?.trim();
  if (named) {
    const found = current.services.find((s) => sameName(s.name, named));
    if (found) return { service: found, isNew: false };
    // A lone blank service takes the name: beside it, it would stay unfinished and block Save.
    const [only, ...others] = current.services;
    return only && others.length === 0 && isBlank(only)
      ? { service: { ...only, name: named }, isNew: false }
      : { service: { ...emptyService(ctx.newId()), name: named }, isNew: true };
  }
  if (current.services.length === 1) return { service: current.services[0]!, isNew: false };
  if (current.services.length === 0) return { service: emptyService(ctx.newId()), isNew: true };
  const names = current.services.map((s) => s.name || "?").join(", ");
  return { error: ctx.t("formChat.hours.serviceNeeded", { names }) };
}

function withFields(
  current: QuickSetupDraft,
  service: ServiceDraft,
  fields: Record<string, string>,
  isNew: boolean
): { service: ServiceDraft; shared: readonly number[] | null } {
  // Opens and closes first: a linked last seating follows them. An explicit one then wins.
  let next = service;
  if (fields.opens !== undefined) next = setServiceTime(next, "opens", fields.opens);
  if (fields.closes !== undefined) next = setServiceTime(next, "closes", fields.closes);
  if (fields.lastSeating !== undefined)
    next = setServiceTime(next, "lastSeating", fields.lastSeating);
  const days = fields.days === undefined ? null : [...new Set(parseDays(fields.days) ?? [])];
  if (days === null) return { service: next, shared: null };
  // The only service follows the shared days; with others (a new one added beside an existing
  // service included), a service keeps its own, so the others' days do not move.
  const alone =
    (isNew ? current.services.length === 0 : current.services.length === 1) && next.days === null;
  return alone
    ? { service: next, shared: days }
    : { service: setServiceDays(next, days, current.days), shared: null };
}

export function applyHoursServicePatch(
  current: QuickSetupDraft,
  fields: Record<string, string>,
  ctx: HoursPatchContext
): HoursServicePatchResult {
  const shape = shapeErrors(fields, ctx);
  if (Object.keys(shape).length > 0) return { ok: false, errors: shape };
  const target = targetOf(current, fields, ctx);
  if ("error" in target) return { ok: false, errors: { service: target.error } };

  const named =
    target.isNew && fields.service
      ? { ...target.service, name: fields.service.trim() }
      : target.service;
  const { service, shared } = withFields(current, named, fields, target.isNew);
  const placed: QuickSetupDraft = target.isNew
    ? { ...current, services: [...current.services, service] }
    : replaceService(current, service);
  const draft = shared === null ? placed : setSharedDays(placed, shared);

  const errors: Errors = {};
  for (const issue of validateDraft(draft)) {
    // Another service's trouble is the form's to flag, not this patch's.
    if (UNFINISHED.has(issue.code) || issue.field === "days") continue;
    if (issue.serviceId !== service.id && issue.otherServiceId !== service.id) continue;
    const key = issue.field === "name" ? "service" : issue.field;
    errors[key] ??= issueMessage(issue, draft, ctx.t, ctx.weekdayName);
  }
  return Object.keys(errors).length === 0 ? { ok: true, draft } : { ok: false, errors };
}
