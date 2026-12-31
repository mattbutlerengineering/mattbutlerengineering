import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import { calledBy, failureLog, localTimeIn, type ApiClient } from "./gen-tool-support.js";

/**
 * The tools of the form-fill route (chat-fills-forms). `propose_form_patch`
 * performs no server write and no network call: it shape-checks the model's
 * proposal and returns it, so it streams to the client, which re-validates it
 * through the form's own rules before anything lands (the chat never saves).
 *
 * Fields mirror the architecture data model. Values are strings because the
 * forms hold strings; the client adapter parses them.
 */

const numeral = (max: number) =>
  z
    .string()
    .regex(/^\d+$/, "must be a whole number")
    .refine((v) => Number(v) > 0 && Number(v) <= max, `must be between 1 and ${max}`);

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const clock = z.string().regex(CLOCK, "must be a 24-hour time like 19:00");
/** A `YYYY-MM-DD` that exists on the calendar: 2026-02-31 has the shape but not the day. */
const isRealDay = (v: string) => {
  const parsed = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === v;
};
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date like 2026-12-04")
  .refine(isRealDay, "must be a real calendar date like 2026-12-04");
const text = (max: number) => z.string().max(max);
/** A whole number in range, or "" to clear the rule (the form's "not set"). */
const optionalCount = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d*$/, "must be a whole number, or empty to clear it")
    .refine(
      (v) => v === "" || (Number(v) >= min && Number(v) <= max),
      `must be between ${min} and ${max}`
    );

const OCCASIONS = ["birthday", "anniversary", "business", "date_night", "other", "none"] as const;
const SEATINGS = ["booth", "patio", "bar", "window", "quiet", "no_preference"] as const;
const occasion = z.enum(OCCASIONS, { error: "must be one of the offered occasions" });
const seating = z.enum(SEATINGS, { error: "must be one of the offered seating preferences" });

/** A comma list whose every item is one of `allowed`, with at most `max` items. */
const listOf = (allowed: readonly string[], max: number, message: string) =>
  z.string().refine((v) => {
    const items = v.split(",");
    return items.length <= max && items.every((item) => allowed.includes(item));
  }, message);

/** A comma list of lowercase three-letter weekday names, as the hours forms name days. */
const dayList = listOf(
  ["sun", "mon", "tue", "wed", "thu", "fri", "sat"],
  7,
  "must be day names like mon,tue,fri"
);
const serviceName = z.string().max(40);
/** One to 31 real calendar dates, comma separated: the Add special dates sheet's rows. */
const dateList = z
  .string()
  .refine(
    (v) =>
      v.split(",").length <= 31 &&
      v.split(",").every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && isRealDay(d)),
    "must be real dates like 2026-12-24,2026-12-25"
  );

/** Availability > Close, Step 1. Step 2 (what happens to bookings) is never the chat's. */
const closeFields = {
  what: z.enum(["venue", "service", "booking"], { error: "must be venue, service or booking" }),
  service: serviceName,
  channels: listOf(["online", "phone", "waitlist"], 3, "must be online, phone, waitlist"),
  when: z.enum(["tonight", "date", "range", "until-reopen"], {
    error: "must be tonight, date, range or until-reopen",
  }),
  date: day,
  from: day,
  to: day,
  staffNote: text(200),
  guestMessage: text(200),
};

/** The patch fields both hours forms share. */
const HOURS_FIELDS = {
  service: serviceName,
  opens: clock,
  lastSeating: clock,
  closes: clock,
  days: dayList,
};

/** form -> the fields the model may set on it. The single extension point. */
const FORM_FIELDS = {
  newReservation: {
    guestId: text(64),
    guestName: text(120),
    guestEmail: text(200),
    guestPhone: text(40),
    partySize: numeral(8),
    date: day,
    startTime: clock,
    tableId: text(64),
    occasion,
    seatingPreference: seating,
  },
  walkIn: {
    guestId: text(64),
    guestName: text(120),
    partySize: numeral(8),
    tableId: text(64),
    occasion,
    seatingPreference: seating,
  },
  editReservation: {
    startTime: clock,
    endTime: clock,
    partySize: numeral(500),
    tableId: text(64),
    notes: text(500),
    occasion,
    seatingPreference: seating,
  },
  guest: {
    name: text(120),
    email: text(200),
    phone: text(40),
    notes: text(500),
    tags: text(200),
    dietaryRestrictions: text(200),
  },
  // Availability > Booking rules. Ranges mirror `LIMITS` in the client's `booking-rules.ts`.
  bookingRules: {
    daysAhead: optionalCount(0, 730),
    noticeHours: optionalCount(0, 720),
    largestParty: optionalCount(1, 100),
    bookingLength: optionalCount(15, 480),
    pacingCovers: optionalCount(1, 1000),
    pacingMinutes: optionalCount(5, 240),
  },
  // Availability > Regular hours and Seasonal editor. One service per patch, named by `service`.
  // Availability > Special dates > Add: each date becomes a Closed row; the message is the guests'.
  specialDates: { dates: dateList, message: text(200) },
  closeVenue: closeFields,
  regularHours: HOURS_FIELDS,
  seasonalHours: { ...HOURS_FIELDS, name: text(60), startsOn: day, endsOn: day },
} as const;

/** Draft keys the model may read but never set (a summary the client builds for the prompt). */
const READ_ONLY_DRAFT_KEYS: Partial<Record<FormName, readonly string[]>> = {
  regularHours: ["services"],
  seasonalHours: ["services"],
};

/** The draft keys that may reach the prompt: the form's own fields and its read-only summaries. */
export function formFillDraftKeys(form: FormName): string[] {
  return [...formFillFields(form), ...(READ_ONLY_DRAFT_KEYS[form] ?? [])];
}

/** What the model is told each form's fields mean. Only the current form's line is sent. */
const FORM_FIELD_HELP: Record<FormName, string> = {
  newReservation:
    "guestId, guestName, guestEmail, guestPhone, partySize (1-8), date (YYYY-MM-DD), startTime (24-hour HH:mm), tableId, occasion, seatingPreference. occasion: birthday, anniversary, business, date_night, other, none. seatingPreference: booth, patio, bar, window, quiet, no_preference.",
  walkIn:
    "guestId, guestName, partySize (1-8), tableId, occasion, seatingPreference. occasion: birthday, anniversary, business, date_night, other, none. seatingPreference: booth, patio, bar, window, quiet, no_preference.",
  editReservation:
    "startTime, endTime (HH:mm), partySize, tableId, notes, occasion, seatingPreference. occasion: birthday, anniversary, business, date_night, other, none. seatingPreference: booth, patio, bar, window, quiet, no_preference.",
  guest: "name, email, phone, notes, tags and dietaryRestrictions (comma lists).",
  closeVenue:
    "what (venue, service or booking), service (the service's name, with what=service), channels (online, phone, waitlist, comma list, with what=booking), when (tonight, date, range or until-reopen), date (with when=date), from and to (YYYY-MM-DD, with range; from alone with until-reopen), staffNote (internal), guestMessage (what guests are told, up to 200 characters).",
  specialDates:
    "dates (comma list of YYYY-MM-DD, each closed all day), message (what guests are told, up to 200 characters).",
  regularHours:
    "service (the service's name; a new name adds a service), opens, lastSeating, closes (24-hour HH:mm), days (comma list of mon,tue,wed,thu,fri,sat,sun).",
  seasonalHours:
    "name (the schedule's name), startsOn, endsOn (YYYY-MM-DD), service (the service's name; a new name adds a service), opens, lastSeating, closes (24-hour HH:mm), days (comma list of mon,tue,wed,thu,fri,sat,sun).",
  bookingRules:
    "daysAhead (0-730 days a guest can book ahead), noticeHours (0-720 hours of notice), largestParty (1-100, the largest party that can book online), bookingLength (15-480 minutes a party of 3 to 4 holds its table; other sizes scale around it), pacingCovers (1-1000, most covers that may start in one window), pacingMinutes (5-240, the pacing window; needs pacingCovers). An empty string clears a rule.",
};

/** The forms whose staff member is picking a guest and a time: they get the lookup tools. */
const RESERVATION_FORMS: readonly FormName[] = [
  "newReservation",
  "walkIn",
  "editReservation",
  "guest",
];

export type FormName = keyof typeof FORM_FIELDS;

export const FORM_NAMES = Object.keys(FORM_FIELDS) as [FormName, ...FormName[]];

/** The field names the model may set (and see in the draft) for a form. */
function formFillFields(form: FormName): string[] {
  return Object.keys(FORM_FIELDS[form]);
}

const FORM_SCHEMAS: Record<FormName, z.ZodType<Record<string, string>>> = Object.fromEntries(
  FORM_NAMES.map((form) => [form, z.object(FORM_FIELDS[form]).partial().strict()])
) as unknown as Record<FormName, z.ZodType<Record<string, string>>>;

export type FormPatch = { form: FormName; data: Record<string, string> };

export type FormPatchProposal = { ok: true; patch: FormPatch } | { ok: false; error: string };

export function proposeFormPatch(input: unknown): FormPatchProposal {
  const { form, data } = (input ?? {}) as { form?: unknown; data?: unknown };
  if (typeof form !== "string" || !(form in FORM_SCHEMAS)) {
    return { ok: false, error: "Unknown form." };
  }
  const parsed = FORM_SCHEMAS[form as FormName].safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join("; ") };
  }
  if (Object.keys(parsed.data).length === 0) {
    return { ok: false, error: "The patch sets no fields." };
  }
  return { ok: true, patch: { form: form as FormName, data: parsed.data } };
}

export const PROPOSE_FORM_PATCH_TOOL = "propose_form_patch";

/** What the tools need from the request. Every API call is a GET with the caller's own token. */
export interface FormFillContext {
  /** The form being filled: it decides which lookups the model gets. */
  readonly form: FormName;
  readonly api: ApiClient;
  readonly venueId: string;
  readonly timeZone?: string | undefined;
  /** The form's current values and service day, for the date and party a time patch lands on. */
  readonly draft: Readonly<Record<string, string>>;
  readonly date?: string | undefined;
  readonly log: FastifyBaseLogger;
}

const MAX_MATCHES = 5;
const LOOKUP_FAILED = "Couldn't look that up just now. Ask the staff member instead of guessing.";
const SAME_NAME =
  "Two or more guests have that exact name. Do not fill any guest field; ask the staff member to pick the guest from the form's own list.";
const GUEST_FIELDS = ["guestId", "guestName", "guestEmail", "guestPhone"] as const;

/** Per-request memory of what the lookups returned, so the patch can be refused against it. */
interface LookupState {
  /** Ids `search_guests` returned this request. */
  readonly guestIds: Set<string>;
  /** What the latest `search_guests` left open: which of several guests, or of several by one name. */
  unclear: "none" | "which" | "same-name";
  /** Open `HH:mm` times by `date|partySize`. */
  readonly slots: Map<string, readonly string[]>;
}

const slotKey = (date: string, partySize: number | string) => `${date}|${partySize}`;

/** Why a patch must not go to the client yet, or undefined when the lookups back it. */
function refusalFor(
  patch: FormPatch,
  state: LookupState,
  ctx: Pick<FormFillContext, "draft" | "date">
): string | undefined {
  const { form, data } = patch;
  if (data.guestId !== undefined && !state.guestIds.has(data.guestId)) {
    return "That guestId was not returned by search_guests in this request. Call search_guests first, and use an id it returned.";
  }
  if (state.unclear !== "none" && GUEST_FIELDS.some((f) => data[f] !== undefined)) {
    if (state.unclear === "same-name") {
      return SAME_NAME;
    }
    return "More than one guest matched. Do not fill any guest field; ask the staff member which guest they mean.";
  }
  if (form === "newReservation" && data.startTime !== undefined) {
    const date = data.date ?? ctx.draft.date ?? ctx.date;
    const party = data.partySize ?? ctx.draft.partySize;
    const open = date && party ? state.slots.get(slotKey(date, party)) : undefined;
    if (open === undefined) {
      return "Call list_open_slots for that date and party size before proposing a time.";
    }
    if (!open.includes(data.startTime)) {
      return `No open slot at ${data.startTime}. Open times: ${open.join(", ") || "none"}.`;
    }
  }
  return undefined;
}

export function createFormFillTools(ctx: FormFillContext): ToolSet {
  const { api, venueId, timeZone, log } = ctx;
  const state: LookupState = {
    guestIds: new Set(),
    unclear: "none",
    slots: new Map(),
  };
  const lookups: ToolSet = {
    search_guests: tool({
      description:
        "Find guests by name. Returns up to 5 matches with id, name and visit count. Use it before filling any guest field; if more than one guest matches, ask the staff member which one.",
      inputSchema: z.object({ name: z.string().min(1).max(120).describe("The guest's name") }),
      execute: async ({ name }) => {
        log.info({ venueId }, "search_guests tool called");
        try {
          const { data } = await api.guests.search({ venueId, query: name });
          // An exact name is the pick, even inside a longer one ("Ana Garcia", "Ana Garcia Lopez").
          const named = calledBy(name, data, (g) => g.name);
          const found = named.length > 0 ? named : data;
          const matches = found.slice(0, MAX_MATCHES).map((g) => ({
            id: g.id,
            name: g.name,
            visitCount: g.visitCount,
          }));
          matches.forEach((m) => state.guestIds.add(m.id));
          if (found.length < 2) state.unclear = "none";
          else state.unclear = named.length > 0 ? "same-name" : "which";
          return state.unclear === "same-name" ? { matches, next: SAME_NAME } : { matches };
        } catch (err) {
          log.error({ ...failureLog(err), venueId }, "search_guests failed");
          return { error: LOOKUP_FAILED };
        }
      },
    }),
    list_open_slots: tool({
      description:
        "List the open reservation times (24-hour HH:mm, venue time) for a date and party size. Call it before proposing a startTime on the new reservation form.",
      inputSchema: z.object({
        date: day.describe("The service day, YYYY-MM-DD"),
        partySize: z.number().int().min(1).max(500),
      }),
      execute: async ({ date, partySize }) => {
        log.info({ venueId }, "list_open_slots tool called");
        const memo = state.slots.get(slotKey(date, partySize));
        if (memo) return { date, partySize, times: memo };
        try {
          const slots = await api.availability.getTimeSlots({ venueId, date, partySize });
          const times = slots
            .filter((s) => s.available)
            .map((s) => localTimeIn(s.time, timeZone))
            .filter((t): t is string => t !== undefined);
          state.slots.set(slotKey(date, partySize), times);
          return { date, partySize, times };
        } catch (err) {
          log.error({ ...failureLog(err), venueId }, "list_open_slots failed");
          return { error: LOOKUP_FAILED };
        }
      },
    }),
  };
  return {
    ...(RESERVATION_FORMS.includes(ctx.form) ? lookups : {}),
    [PROPOSE_FORM_PATCH_TOOL]: tool({
      description:
        "Fill fields on the current form with values the staff member stated. Call at most once per turn, only with values they gave. Never guess.",
      inputSchema: z.object({
        form: z.enum(FORM_NAMES),
        data: z
          .record(z.string(), z.string())
          .describe(`Field name to value, all strings. ${FORM_FIELD_HELP[ctx.form]}`),
      }),
      execute: async (input) => {
        const proposal = proposeFormPatch(input);
        if (!proposal.ok) return proposal;
        const error = refusalFor(proposal.patch, state, ctx);
        return error === undefined ? proposal : { ok: false as const, error };
      },
    }),
  };
}
