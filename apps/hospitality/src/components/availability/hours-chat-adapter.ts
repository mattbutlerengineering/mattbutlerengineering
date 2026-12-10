import type { TFunction } from "i18next";
import type { FormChatAdapter, FormPatch } from "../form-chat/form-chat-adapter.js";
import type { FormPatchOutcome } from "../form-chat/form-chat-stream.js";
import {
  HOURS_SERVICE_FIELDS,
  applyHoursServicePatch,
  hoursDraftSummary,
  type HoursPatchContext,
} from "./hours-chat-patch.js";
import type { QuickSetupDraft } from "./quick-setup-draft.js";

/**
 * The side of the form chat the Regular hours and Seasonal editors share. Policy only: the editor
 * hands in its draft and its own change handlers, and nothing here saves anything. The week goes
 * through `applyHoursServicePatch`, whose gate is the editor's own `validateDraft`.
 */

/** The Seasonal editor's own fields; the dates are offered only while a schedule is new. */
export interface ScheduleBindings {
  readonly name: string;
  readonly startsOn: string | null;
  readonly endsOn: string | null;
  readonly datesEditable: boolean;
  /**
   * The whole draft as Starting would show it, services' own days included. Given only while a new
   * schedule has no Starting and still follows the regular week: the shown draft has no days then.
   */
  readonly draftOnceStarted?: QuickSetupDraft;
  readonly setName: (name: string) => void;
  readonly setStartsOn: (date: string | null) => void;
  readonly setEndsOn: (date: string | null) => void;
}

export interface HoursBindings extends Omit<HoursPatchContext, "newId"> {
  readonly form: "regularHours" | "seasonalHours";
  readonly draft: QuickSetupDraft;
  /** The editor's change handler: it applies the form's own rules about days and the like. */
  readonly onChange: (next: QuickSetupDraft) => void;
  readonly newId: () => string;
  readonly schedule?: ScheduleBindings;
  readonly t: TFunction;
}

const SCHEDULE_FIELDS = ["name", "startsOn", "endsOn"] as const;
const NAME_MAX_LENGTH = 60;

const split = (data: Record<string, string>) => ({
  hours: Object.fromEntries(Object.entries(data).filter(([k]) => isHoursField(k))),
  schedule: Object.fromEntries(Object.entries(data).filter(([k]) => isScheduleField(k))),
});

const isHoursField = (key: string) => (HOURS_SERVICE_FIELDS as readonly string[]).includes(key);
const isScheduleField = (key: string) => (SCHEDULE_FIELDS as readonly string[]).includes(key);

/** A `YYYY-MM-DD` that exists on the calendar: 2027-02-31 has the shape but not the day. */
function isRealDay(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function scheduleErrors(fields: Record<string, string>, b: HoursBindings): Record<string, string> {
  const schedule = b.schedule;
  if (Object.keys(fields).length === 0) return {};
  if (schedule === undefined) return { name: b.t("formChat.hours.notOnThisForm") };
  const errors: Record<string, string> = {};
  if (fields.name !== undefined && fields.name.trim().length > NAME_MAX_LENGTH) {
    errors.name = b.t("formChat.hours.nameTooLong", { max: NAME_MAX_LENGTH });
  }
  for (const key of ["startsOn", "endsOn"] as const) {
    const value = fields[key];
    if (value === undefined) continue;
    if (!schedule.datesEditable) errors[key] = b.t("formChat.hours.datesFixed");
    else if (!isRealDay(value)) errors[key] = b.t("formChat.hours.notADate", { value });
  }
  const startsOn = fields.startsOn ?? schedule.startsOn;
  const endsOn = fields.endsOn ?? schedule.endsOn;
  if (Object.keys(errors).length === 0 && startsOn && endsOn && endsOn < startsOn) {
    errors.endsOn = b.t("availabilitySchedules.blocked.endBeforeStart");
  }
  return errors;
}

export function createHoursChatAdapter(b: HoursBindings): FormChatAdapter {
  const ctx: HoursPatchContext = { t: b.t, newId: b.newId, weekdayName: b.weekdayName };
  // The form re-renders only after a reply's patches have all landed, so a second patch builds on
  // the first through this, not on `b.draft`. A new render builds a new adapter and drops it.
  let committed: QuickSetupDraft | null = null;
  const current = () => committed ?? b.draft;
  /**
   * The week an hours patch lands on. A days patch before Starting must not start from the shown
   * draft: the editor keeps what it is handed, and the services the patch does not name would lose
   * their own days. With Starting in the same turn the shared days come too; without it they stay
   * unset, so a dateless schedule never takes the whole regular week.
   */
  const weekFor = (data: Record<string, string>): QuickSetupDraft => {
    const full = b.schedule?.draftOnceStarted;
    if (!full || data.days === undefined) return current();
    return data.startsOn !== undefined ? full : { ...full, days: b.draft.days };
  };
  return {
    form: b.form,
    draftOf: () => ({
      services: hoursDraftSummary(current()),
      ...(b.schedule
        ? {
            name: b.schedule.name,
            startsOn: b.schedule.startsOn ?? "",
            endsOn: b.schedule.endsOn ?? "",
          }
        : {}),
    }),
    async validate(patch: FormPatch): Promise<FormPatchOutcome> {
      const { hours, schedule } = split(patch.data);
      // An existing schedule's days are tied to its assignment: the editor hides them.
      const daysFixed: Record<string, string> =
        b.schedule && !b.schedule.datesEditable && hours.days !== undefined
          ? { days: b.t("formChat.hours.daysFixed") }
          : {};
      const week =
        Object.keys(hours).length > 0
          ? applyHoursServicePatch(weekFor(patch.data), hours, ctx)
          : null;
      const errors = {
        ...(week && !week.ok ? week.errors : {}),
        ...daysFixed,
        ...scheduleErrors(schedule, b),
      };
      return Object.keys(errors).length > 0
        ? { kind: "rejected", errors }
        : { kind: "applied", data: patch.data };
    },
    commit(data) {
      const { hours, schedule } = split(data);
      if (Object.keys(hours).length > 0) {
        const week = applyHoursServicePatch(weekFor(data), hours, ctx);
        if (week.ok) {
          committed = week.draft;
          b.onChange(week.draft);
        }
      }
      if (!b.schedule) return;
      if (schedule.name !== undefined) b.schedule.setName(schedule.name);
      if (schedule.startsOn !== undefined) b.schedule.setStartsOn(schedule.startsOn);
      if (schedule.endsOn !== undefined) b.schedule.setEndsOn(schedule.endsOn);
    },
  };
}
