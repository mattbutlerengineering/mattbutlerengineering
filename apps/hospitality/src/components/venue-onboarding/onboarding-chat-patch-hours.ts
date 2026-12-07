import type { QuickSetupDraft, ServiceDraft } from "../availability/quick-setup-draft.js";
import {
  effectiveDays,
  emptyService,
  replaceService,
  setServiceDays,
  setServiceTime,
  setSharedDays,
} from "../availability/quick-setup-draft.js";
import { issueMessage, validateDraft } from "../availability/quick-setup-validate.js";
import {
  CLOCK,
  UNFINISHED,
  dayNames,
  parseDays,
  weekdayLabel,
} from "../availability/hours-chat-patch.js";
import { localeRuntime } from "../../i18n/runtime.js";

// Same rules as the availability editors' hours patch; the consumers import them from here.
export { parseDays, weekdayLabel };

/**
 * The hours patch (#9475): the quick-setup card's first service, as strings. The card's own
 * `validateDraft` (the wizard's legacy-reader rules) is the gate, so the chat refuses exactly
 * what the card would flag. A draft that is merely unfinished (a lone opening time) is not an
 * error: the owner's next message, or the form, completes it.
 */

export const HOURS_FIELDS = ["serviceName", "opens", "closes", "lastSeating", "days"] as const;

const FIRST_SERVICE_ID = "onboarding-service-1";

function firstService(draft: QuickSetupDraft): ServiceDraft {
  return draft.services[0] ?? emptyService(FIRST_SERVICE_ID);
}

/** The first service as the flat strings the patch and the server's `draft` use. */
export function hoursDraftOf(draft: QuickSetupDraft): Record<string, string> {
  const service = firstService(draft);
  const running = effectiveDays(draft, service);
  return {
    serviceName: service.name,
    opens: service.opens ?? "",
    closes: service.closes ?? "",
    lastSeating: service.lastSeating ?? "",
    days: dayNames(running),
  };
}

type Errors = Partial<Record<string, string>>;

/** Shape errors for the fields themselves, before the draft is built. */
function fieldErrors(fields: Record<string, string>): Errors {
  const t = localeRuntime.i18n.t;
  const errors: Errors = {};
  for (const key of ["opens", "closes", "lastSeating"] as const) {
    const value = fields[key];
    if (value !== undefined && !CLOCK.test(value)) {
      errors[key] = t("onboarding.chat.notOffered.time", { value });
    }
  }
  const days = fields.days;
  if (days !== undefined && parseDays(days) === null) {
    errors.days = t("onboarding.chat.notOffered.days", { value: days });
  }
  const name = fields.serviceName;
  if (name !== undefined && name.trim() === "") {
    errors.serviceName = t("onboarding.chat.notOffered.serviceName");
  }
  return errors;
}

function build(current: QuickSetupDraft, fields: Record<string, string>): QuickSetupDraft {
  let service = firstService(current);
  if (fields.serviceName !== undefined) service = { ...service, name: fields.serviceName.trim() };
  // Opens and closes first: a linked last seating follows them. An explicit one then wins.
  if (fields.opens !== undefined) service = setServiceTime(service, "opens", fields.opens);
  if (fields.closes !== undefined) service = setServiceTime(service, "closes", fields.closes);
  if (fields.lastSeating !== undefined) {
    service = setServiceTime(service, "lastSeating", fields.lastSeating);
  }
  const days = fields.days === undefined ? null : parseDays(fields.days);
  if (days === null) return replaceOrAdd(current, service);
  const shared = [...new Set(days)];
  return setSharedDays(replaceOrAdd(current, setServiceDays(service, null, shared)), shared);
}

function replaceOrAdd(draft: QuickSetupDraft, service: ServiceDraft): QuickSetupDraft {
  return draft.services.length === 0
    ? { ...draft, services: [service] }
    : replaceService(draft, service);
}

function weekdayName(weekday: number): string {
  return weekdayLabel(weekday, localeRuntime.i18n.language);
}

/** Everything the card would still flag, by patch field: empty means the step is complete. */
export function unfinishedHoursErrors(draft: QuickSetupDraft): Errors {
  const t = localeRuntime.i18n.t;
  const errors: Errors = {};
  for (const issue of validateDraft(draft, { legacyReader: true })) {
    const key = issue.field === "name" ? "serviceName" : issue.field;
    errors[key] ??= issueMessage(issue, draft, t, weekdayName);
  }
  return errors;
}

export type HoursPatchResult = { ok: true; draft: QuickSetupDraft } | { ok: false; errors: Errors };

export function applyHoursPatch(
  current: QuickSetupDraft,
  fields: Record<string, string>
): HoursPatchResult {
  const shape = fieldErrors(fields);
  if (Object.keys(shape).length > 0) return { ok: false, errors: shape };

  const draft = build(current, fields);
  const t = localeRuntime.i18n.t;
  const errors: Errors = {};
  for (const issue of validateDraft(draft, { legacyReader: true })) {
    if (UNFINISHED.has(issue.code) || issue.field === "days") continue;
    const key = issue.field === "name" ? "serviceName" : issue.field;
    errors[key] ??= issueMessage(issue, draft, t, weekdayName);
  }
  return Object.keys(errors).length === 0 ? { ok: true, draft } : { ok: false, errors };
}
