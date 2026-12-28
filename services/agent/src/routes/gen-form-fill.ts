/// <reference types="@fastify/rate-limit" />
import { z } from "zod";
import { createGenRoute } from "./gen-route-factory.js";
import {
  FORM_NAMES,
  PROPOSE_FORM_PATCH_TOOL,
  createFormFillTools,
  formFillDraftKeys,
} from "./gen-form-fill-tools.js";
import { isTimeZone } from "./gen-onboarding-tools.js";
import { agentApiOrigin } from "./gen-agent.js";
import { weekdayIn } from "./gen-agent-prompt.js";
import { todayIn } from "./gen-tool-support.js";
// eslint-disable-next-line no-restricted-imports -- the lookups call the reservation API on behalf of the authenticated user
import { createApiClient } from "@mbe/api-client";

/**
 * Chat that fills the reservation-side staff forms (chat-fills-forms). Venue
 * scoped, authenticated like the other gen routes; its patch tool writes nothing
 * (the client re-validates the streamed patch and the form's own save stays the
 * only write).
 */

const MAX_MESSAGES = 6;
const MAX_MESSAGE_CHARS = 600;
const MAX_DRAFT_FIELDS = 20;
/** The longest note a form holds: the patch replaces it, so the model must see all of it (#14611). */
const MAX_DRAFT_VALUE_CHARS = 500;
const MAX_TABLES = 100;

const GenFormFillBodySchema = z.object({
  /** Short history only: the current form's exchange. */
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(MAX_MESSAGE_CHARS),
      })
    )
    .min(1)
    .max(MAX_MESSAGES),
  form: z.enum(FORM_NAMES),
  /** The venue the staff member works in; the API checks membership with their token. */
  venueId: z.string().min(1).max(64),
  /** The form's current values, so hand edits reach the model. */
  draft: z
    .record(z.string().max(64), z.string().max(MAX_DRAFT_VALUE_CHARS))
    .refine((d) => Object.keys(d).length <= MAX_DRAFT_FIELDS, {
      message: "draft has too many fields",
    })
    .default({}),
  /** Tables the client already holds, so the model can pick one without a lookup. */
  tables: z
    .array(
      z.object({
        id: z.string().max(64),
        name: z.string().max(80),
        capacity: z.number().int().min(0).max(1000),
      })
    )
    .max(MAX_TABLES)
    .default([]),
  /** The service day shown on the form (YYYY-MM-DD), so "Friday" resolves. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  locale: z.string().max(16).optional(),
  timeZone: z
    .string()
    .max(64)
    .refine(isTimeZone, { message: "timeZone must be an IANA time zone" })
    .optional(),
});

type GenFormFillBody = z.infer<typeof GenFormFillBodySchema>;

/** A guest's stored contact data never goes to the model, even when it sits in the form. */
const CONTACT_FIELDS: readonly string[] = ["guestEmail", "guestPhone", "email", "phone"];

/** The role line and the rules that belong to one form. Short on purpose: paid for every turn. */
function formGuide(form: string): { intro: string; rules: string[] } {
  if (form === "bookingRules") {
    return {
      intro:
        "You help a restaurant manager fill in the venue's booking rules form by chat. Be brief.",
      rules: [
        "- Days ahead and notice are whole numbers (days, hours). Party size is the largest party that can book online. Pacing is the most covers that may start in a window of pacingMinutes; a window needs a cover cap.",
        '- To clear a rule ("no limit", "remove it"), set that field to an empty string.',
      ],
    };
  }
  if (form === "closeVenue") {
    return {
      intro:
        "You help a restaurant manager fill in the first step of the Close form by chat. Be brief.",
      rules: [
        "- You set what is closed (venue, one service, or booking channels) and when (tonight, one date, a date range, or until they reopen). Dates are YYYY-MM-DD, today or later.",
        "- Consecutive days ('Monday and Tuesday', 'Dec 24 to 26') are one date range: set when=range with `from` as the first day and `to` as the last. Only dates that are not next to each other are several dates.",
        "- You cannot set a start time, several separate dates, weekly repeats or a floor plan section; say so and point to the form's own options.",
        "- Put a reason the staff member gave ('for a private event') in `staffNote`, and in your reply name the date in plain words ('tomorrow, Monday Dec 7'), never only as YYYY-MM-DD.",
        "- Closing can cancel or move bookings, and the staff member decides that on the next step. Never confirm, press Next or Close, or say anything is closed; you only fill the first step.",
        "- Fill `guestMessage` or `staffNote` only from wording the staff member gave.",
      ],
    };
  }
  if (form === "specialDates") {
    return {
      intro:
        "You help a restaurant manager fill in the add special dates (closures) form by chat. Be brief.",
      rules: [
        "- Each date in `dates` is closed all day. Dates are YYYY-MM-DD, comma separated, today or later; setting `dates` replaces the list, so repeat the dates already in 'dates=' that should stay.",
        "- `message` is what guests are told about the closure. Only fill it when the staff member gave wording or asked for one; keep it short and plain.",
        "- You cannot set special hours, times of day, or close one service here; say so and point to the form's own options.",
      ],
    };
  }
  if (form === "regularHours" || form === "seasonalHours") {
    const seasonal = form === "seasonalHours";
    return {
      intro: `You help a restaurant manager fill in the venue's ${seasonal ? "seasonal hours" : "regular hours"} form by chat. Be brief.`,
      rules: [
        "- Times are 24-hour HH:mm ('10 pm' is 22:00). Days are lowercase three-letter names, comma separated (mon,tue,fri). 'services=' shows each service now.",
        "- Fill one service per turn and name it in `service`. A new name adds a service. If there are several services and the staff member did not say which, ask.",
        "- Hours that differ on some days ('Fridays close at 11') cannot be set here; say so and ask them to use the form's different-hours option.",
        ...(seasonal
          ? [
              "- Dates are YYYY-MM-DD. `startsOn` and `endsOn` are the first and last day the schedule applies.",
            ]
          : []),
      ],
    };
  }
  return {
    intro: "You help restaurant staff fill in a reservation form by chat. Be brief.",
    rules: [
      "- Never fill a guest field from memory: call search_guests first and use only an id it returned. If it finds more than one guest, ask which one (name and visit count) and fill no guest field yet.",
      "- On the newReservation form, call list_open_slots before proposing a startTime and use only a time it listed.",
    ],
  };
}

function formFillSystemPrompt(parsed: GenFormFillBody): string {
  const guide = formGuide(parsed.form);
  // Only this form's own fields reach the prompt: the draft is client-supplied.
  const allowed = formFillDraftKeys(parsed.form);
  const draft = Object.entries(parsed.draft)
    .filter(([k]) => allowed.includes(k) && !CONTACT_FIELDS.includes(k))
    .map(([k, v]) => `${k}=${v === "" ? "(empty)" : v}`)
    .join(", ");
  const tables = parsed.tables.map((t) => `${t.id}=${t.name} (seats ${t.capacity})`).join("; ");
  return [
    guide.intro,
    `Form: ${parsed.form}. Form now: ${draft || "(nothing yet)"}.`,
    parsed.date ? `Service day on the form: ${parsed.date}.` : "",
    parsed.timeZone
      ? `Today is ${weekdayIn(parsed.timeZone, new Date())}, ${todayIn(parsed.timeZone)} (${parsed.timeZone}).`
      : "",
    parsed.timeZone ? `Venue time zone: ${parsed.timeZone}.` : "",
    tables ? `Tables (id=name): ${tables}.` : "",
    parsed.locale ? `Reply in the user's language (${parsed.locale}).` : "",
    "Rules:",
    `- Take values only from the staff member's own words, then call ${PROPOSE_FORM_PATCH_TOOL} for this form. Call it at most once per turn.`,
    "- Resolve a weekday name ('Friday') to the next upcoming such day from today, never a past date; 'tomorrow' and 'tonight' likewise. Dates are YYYY-MM-DD.",
    "- Never invent a value. If the words leave a field unclear or missing, ask ONE short question instead of guessing.",
    "- Leave fields the staff member did not mention out of the patch; do not repeat values already in the form.",
    ...guide.rules,
    "- You only fill the form. Staff review it and press the form's own save button; never say it is saved.",
    "- After the tool call, confirm in one short sentence what you filled in.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/** Fields of the per-run info line, so cost per filled form can be queried by form. */
export function formFillCostFields(userId: string | undefined, form: string, costMicroUsd: number) {
  return { userId, form, costMicroUsd };
}

export const genFormFillRoutes = createGenRoute({
  path: "/api/gen/form-fill",
  // Distinct label: the log query for cost per filled form filters on it.
  costLogLabel: "gen-form-fill cost log",
  rateLimit: { max: 60, timeWindow: "1 hour" },
  schema: GenFormFillBodySchema,
  streamFormat: "ndjson",
  emitTraceId: true,
  // search, slots, propose, confirm.
  maxSteps: 4,
  getSystemPrompt: (parsed) => formFillSystemPrompt(parsed),
  onRunCost: (request, costMicroUsd) => {
    // The run only starts after the body parsed, so `form` is a known form id.
    const { form } = request.body as { form: string };
    request.log.info(formFillCostFields(request.user?.id, form, costMicroUsd), "gen-form-fill run");
  },
  getTools: (request, parsed) => {
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
    // The caller's own token: the API enforces venue membership, the route adds no check.
    const api = createApiClient({
      baseUrl: agentApiOrigin(process.env.API_BASE_URL),
      getAccessToken: () => token,
    });
    return createFormFillTools({
      form: parsed.form,
      api,
      venueId: parsed.venueId,
      timeZone: parsed.timeZone,
      draft: parsed.draft,
      date: parsed.date,
      log: request.log,
    });
  },
});
