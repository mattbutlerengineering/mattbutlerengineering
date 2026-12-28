/**
 * Chat UI tools (#12048): the model calls one, the runner turns its result into a
 * `suggestions`, `question` or `plan` NDJSON event. The model never writes event JSON.
 * Read-only and chat-only: MCP must not expose them (ADR-052). Strings are model
 * output shown to staff, so lengths are capped here and the client renders text only.
 */
import { tool } from "ai";
import type { ToolSet } from "ai";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { CHAT_PAGE_NAMES } from "./gen-agent-pages.js";
import { proposeFormPatch } from "./gen-form-fill-tools.js";
import { failureLog, localTimeIn, todayIn, type ApiClient } from "./gen-tool-support.js";

export interface ConversationToolsOptions {
  readonly api?: ApiClient | undefined;
  readonly venueId?: string | undefined;
  readonly timeZone?: string | undefined;
  readonly log?: FastifyBaseLogger | undefined;
}

export const CONVERSATION_TOOL_NAMES = [
  "suggest_followups",
  "ask_choice",
  "propose_plan",
  "offer_navigation",
  "offer_form",
] as const;

// A vague part of day closing the message. Anything after it (a time, a second request) fails.
const VAGUE_WHEN =
  / (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow) (?:morning|afternoon|evening|night)$/i;
// What may come before it: one availability or new-booking request with a party size.
const ASKS: readonly RegExp[] = [
  /^(?:please )?(?:do (?:we|you) have|have (?:we|you) got|(?:is|are) there) (any )?(?:room|space|availability|openings?|a table) for \d+(?: (?:people|guests))?$/i,
  /^(?:anything (?:open|available)|any (?:room|space|availability|openings|tables)) for \d+(?: (?:people|guests))?$/i,
  /^(?:please )?(?:can|could) (?:we|you) (?:fit|seat|book) (?:in )?a party of \d+$/i,
];
const BOOKING_VERB = /^(?:please )?(?:(?:can|could) (?:we|you) )?(?:fit|seat|book) /i;
const BOOKING_PARTY = / for \d+(?: (?:people|guests))?$/i;
/** A closing party size in words; the shapes above then read it as digits. */
const SIZE_IN_WORDS =
  / (for|of) (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?=(?: (?:people|guests))?$)/i;
const GUEST_NAME_WORD = /^[a-z][a-z'-]*$/i;
/** A service or a time in the name slot means staff already said when (#14023). */
const NOT_NAME_WORDS: ReadonlySet<string> = new Set(
  (
    "breakfast brunch lunch dinner supper at after around by from about half quarter past " +
    "noon midday midnight one two three four five six seven eight nine ten eleven twelve"
  ).split(" ")
);

/** True for "seven-thirty" or "eightish", not for "Trish" or "Stone": whole parts only. */
function isTimeWord(word: string): boolean {
  const parts = word.toLowerCase().split("-");
  return parts.some((part) => NOT_NAME_WORDS.has(part.replace(/ish$/, "")));
}

/** "Book Lee Example for 4": a verb, a guest name of up to three words, then the party size. */
function isNewBooking(asked: string): boolean {
  const verb = BOOKING_VERB.exec(asked);
  if (!verb) return false;
  const rest = ` ${asked.slice(verb[0].length)}`;
  const party = BOOKING_PARTY.exec(rest);
  if (!party) return false;
  const name = rest.slice(0, party.index).split(" ").filter(Boolean);
  return name.length <= 3 && name.every((w) => GUEST_NAME_WORD.test(w) && !isTimeWord(w));
}

/**
 * #14023: "room for 4 on Friday night?" names a part of a day but no service or time, so the
 * chat asks before it checks (Owner decision 2026-12-27). A day alone is checked as it is.
 * The whole message must be that one request. Deliberately narrow and English only: anything
 * else is left to the model and the prompt.
 */
export function needsServiceQuestion(request: string): boolean {
  const text = request
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[?.!]$/, "")
    .replace(/,? please$/i, "");
  const when = VAGUE_WHEN.exec(text);
  if (!when) return false;
  const asked = text
    .slice(0, when.index)
    .replace(/ (?:this|next)$/i, "")
    .replace(/ on$/i, "")
    .replace(SIZE_IN_WORDS, " $1 1");
  return ASKS.some((shape) => shape.test(asked)) || isNewBooking(asked);
}

interface FinishedStep {
  readonly toolCalls: ReadonlyArray<{ readonly toolName: string; readonly toolCallId?: string }>;
  readonly toolResults?: ReadonlyArray<{ readonly toolCallId: string; readonly output?: unknown }>;
}

/**
 * What `ask_choice` decides about a step, or nothing. The runner and the chat eval both call
 * this (#14095, #14023), so the two cannot drift.
 */
export function askChoiceStep(input: {
  readonly stepNumber: number;
  readonly steps: ReadonlyArray<FinishedStep> | undefined;
  readonly offered: readonly string[];
  /** The newest user message. */
  readonly request: string;
}):
  | { activeTools: string[]; toolChoice: { type: "tool"; toolName: string } }
  | { toolChoice: "none" }
  | undefined {
  const { stepNumber, steps, offered, request } = input;
  if (stepNumber === 0 && offered.includes("ask_choice") && needsServiceQuestion(request)) {
    return { activeTools: ["ask_choice"], toolChoice: { type: "tool", toolName: "ask_choice" } };
  }
  // #13618: once ask_choice asked, answer in text without proposing writes on guessed values.
  return steps?.some(stepAskedQuestion) ? { toolChoice: "none" } : undefined;
}

function stepAskedQuestion(step: FinishedStep): boolean {
  const questionIds = new Set(
    step.toolResults
      ?.filter(
        (r) => (r.output as { event?: { type?: unknown } } | null)?.event?.type === "question"
      )
      .map((r) => r.toolCallId)
  );
  return step.toolCalls.some(
    (call) => call.toolName === "ask_choice" && questionIds.has(call.toolCallId ?? "")
  );
}

export type ConversationEvent =
  | { readonly type: "suggestions"; readonly items: readonly string[] }
  | {
      readonly type: "question";
      readonly id: string;
      readonly prompt: string;
      readonly options: readonly { readonly id: string; readonly label: string }[];
      readonly multi?: boolean;
      readonly allowOther?: boolean;
      readonly recommended?: number;
      readonly why?: string;
    }
  | {
      readonly type: "plan";
      readonly steps: readonly { readonly id: string; readonly label: string }[];
    }
  | {
      /** A button the user taps to go to a page; the client builds the path and never navigates alone. */
      readonly type: "navigation";
      readonly page: string;
      readonly focus?: { readonly kind: string; readonly id: string };
      readonly focusDate?: string;
      readonly label: string;
      /** With `offer_form`: the form to open and the patch to apply there; the user saves in the form. */
      readonly form?: { readonly id: string; readonly data: Readonly<Record<string, string>> };
    };

const text = (max: number) => z.string().trim().min(1).max(max);
const option = z.object({ id: text(40), label: text(60) });
const step = z.object({ id: text(40), label: text(80) });

const suggestInput = z.object({ items: z.array(text(60)).min(1).max(3) });
const choiceInput = z
  .object({
    prompt: text(140),
    options: z.array(option).min(2).max(6),
    multi: z.boolean().optional(),
    allowOther: z.boolean().optional(),
    recommended: z.number().int().min(0).optional(),
    why: text(100).optional(),
  })
  // De-duplicate first: `recommended` is a position in the options the client receives.
  .transform((v) => ({ ...v, options: unique(v.options, (o) => o.id) }))
  .refine((v) => v.recommended === undefined || v.recommended < v.options.length, {
    message: "recommended must be the position of one listed option",
    path: ["recommended"],
  });
const planInput = z.object({ steps: z.array(step).min(2).max(8) });

const FOCUS_KINDS = ["reservation", "floorPlan", "menu"] as const;

const navigationInput = z.object({
  page: z.enum(CHAT_PAGE_NAMES),
  focus: z.object({ kind: z.enum(FOCUS_KINDS), id: z.string().regex(/^[\w-]{1,64}$/) }).optional(),
  focusDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  label: text(60),
});

const RECORD_ID = /^[\w-]{1,64}$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Forms the app can open prefilled from the chat (#12620, #12942), and the page each one lives on. */
const OFFERABLE_FORM_PAGES = {
  newReservation: "reservations",
  walkIn: "timeline",
  editReservation: "timeline",
  guest: "guests",
} as const;

type OfferableFormId = keyof typeof OFFERABLE_FORM_PAGES;

const OFFERABLE_FORM_FOCUS_KINDS: Partial<Record<OfferableFormId, string>> = {
  editReservation: "reservation",
  guest: "guest",
};

const offerFormInput = z.object({
  formId: z.enum(["newReservation", "walkIn", "editReservation", "guest"]),
  patch: z.record(z.string(), z.string()),
  label: text(60),
  recordId: z.string().regex(RECORD_ID, "recordId must be a valid id").optional(),
  focusDate: z.string().regex(CALENDAR_DATE, "focusDate must be YYYY-MM-DD").optional(),
});

function localDateOf(iso: unknown, timeZone: string | undefined): string | undefined {
  if (typeof iso !== "string") return undefined;
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return undefined;
  try {
    return todayIn(timeZone, instant);
  } catch {
    return undefined;
  }
}

async function listOpenLocalTimes(
  api: ApiClient,
  venueId: string,
  date: string,
  partySize: number,
  timeZone: string | undefined,
  log: FastifyBaseLogger | undefined
): Promise<{ ok: true; times: string[] } | { ok: false; error: string }> {
  try {
    const slots = await api.availability.getTimeSlots({ venueId, date, partySize });
    const times = slots
      .filter((s) => s.available)
      .map((s) => localTimeIn(s.time, timeZone))
      .filter((t): t is string => t !== undefined);
    return { ok: true, times };
  } catch (err) {
    log?.error({ ...failureLog(err), venueId, date, partySize }, "offer_form slot lookup failed");
    return { ok: false, error: "Could not check open time slots right now" };
  }
}

type GroundResult =
  { ok: true; data: Record<string, string>; focusDate?: string } | { ok: false; error: string };

async function groundOfferForm(
  formId: OfferableFormId,
  data: Record<string, string>,
  recordId: string | undefined,
  focusDate: string | undefined,
  options: ConversationToolsOptions | undefined
): Promise<GroundResult> {
  const api = options?.api;
  const venueId = options?.venueId;
  if (!api || !venueId) return { ok: true, data, ...(focusDate ? { focusDate } : {}) };
  const { timeZone, log } = options;
  const grounded: Record<string, string> = { ...data };
  let resolvedFocusDate = focusDate;

  // 1. Validate target record ownership when editing an existing reservation or guest.
  let existingReservation:
    { venueId: string | null; startTime: string; partySize: number } | undefined;
  if (formId === "editReservation" && recordId) {
    try {
      const found = await api.reservations.get(recordId);
      if (found.venueId !== venueId) {
        return { ok: false, error: "Reservation was not found in this venue" };
      }
      existingReservation = found;
      resolvedFocusDate ??= localDateOf(found.startTime, timeZone);
    } catch (err) {
      log?.error({ ...failureLog(err), venueId, recordId }, "offer_form reservation lookup failed");
      return { ok: false, error: "Reservation was not found in this venue" };
    }
  }

  if (formId === "guest" && recordId) {
    try {
      const found = await api.guests.get(recordId);
      if (found.venueId !== venueId) {
        return { ok: false, error: "Guest was not found in this venue" };
      }
    } catch (err) {
      log?.error({ ...failureLog(err), venueId, recordId }, "offer_form guest lookup failed");
      return { ok: false, error: "Guest was not found in this venue" };
    }
  }

  // 2. Pre-ground time slots so offer_form never emits an unbookable startTime.
  if (formId === "newReservation" && grounded.startTime !== undefined) {
    const date = grounded.date ?? resolvedFocusDate;
    const partySize = grounded.partySize ? Number(grounded.partySize) : undefined;
    if (!date || !partySize) {
      return {
        ok: false,
        error: "Include date and partySize with startTime so availability can be verified",
      };
    }
    const open = await listOpenLocalTimes(api, venueId, date, partySize, timeZone, log);
    if (!open.ok) return open;
    if (!open.times.includes(grounded.startTime)) {
      return {
        ok: false,
        error:
          open.times.length > 0
            ? `No open slot at ${grounded.startTime} on ${date} for ${partySize}. Open times: ${open.times.join(", ")}`
            : `No open slots on ${date} for ${partySize}`,
      };
    }
  }

  if (formId === "editReservation" && grounded.startTime !== undefined) {
    const date = resolvedFocusDate;
    const partySize = grounded.partySize
      ? Number(grounded.partySize)
      : existingReservation?.partySize;
    if (!date || !partySize) {
      return {
        ok: false,
        error:
          "Include recordId (or focusDate and partySize) with startTime so availability can be verified",
      };
    }
    const existingLocalTime = existingReservation
      ? localTimeIn(existingReservation.startTime, timeZone)
      : undefined;
    const existingLocalDate = existingReservation
      ? localDateOf(existingReservation.startTime, timeZone)
      : undefined;
    const keepsOwnSlot =
      existingReservation !== undefined &&
      existingLocalDate === date &&
      existingLocalTime === grounded.startTime &&
      partySize === existingReservation.partySize;
    if (!keepsOwnSlot) {
      const open = await listOpenLocalTimes(api, venueId, date, partySize, timeZone, log);
      if (!open.ok) return open;
      if (!open.times.includes(grounded.startTime)) {
        return {
          ok: false,
          error:
            open.times.length > 0
              ? `No open slot at ${grounded.startTime} on ${date} for ${partySize}. Open times: ${open.times.join(", ")}`
              : `No open slots on ${date} for ${partySize}`,
        };
      }
    }
  }

  // 3. Validate explicit guestId and pre-ground guestName when uniquely matched.
  if (formId === "newReservation" || formId === "walkIn") {
    if (grounded.guestId !== undefined) {
      try {
        const guest = await api.guests.get(grounded.guestId);
        if (guest.venueId !== venueId) {
          return {
            ok: false,
            error: "That guestId does not belong to this venue. Search guests first",
          };
        }
      } catch (err) {
        log?.error({ ...failureLog(err), venueId }, "offer_form guestId lookup failed");
        return {
          ok: false,
          error: "That guestId was not found in this venue. Search guests first",
        };
      }
    } else if (grounded.guestName) {
      try {
        const { data: matches } = await api.guests.search({
          venueId,
          query: grounded.guestName,
        });
        if (matches.length === 1 && matches[0]) {
          grounded.guestId = matches[0].id;
        } else if (matches.length > 1) {
          const needle = grounded.guestName.trim().toLowerCase();
          const exact = matches.filter((g) => g.name.trim().toLowerCase() === needle);
          if (exact.length === 1 && exact[0]) {
            grounded.guestId = exact[0].id;
          }
        }
      } catch (err) {
        log?.warn({ ...failureLog(err), venueId }, "offer_form guestName lookup skipped");
      }
    }
  }

  return {
    ok: true,
    data: grounded,
    ...(resolvedFocusDate ? { focusDate: resolvedFocusDate } : {}),
  };
}

const failureText = (what: string, reason: string) => ({
  error: `${what} not shown: ${reason}. Fix the input and call again, or answer in text.`,
});
const failure = (what: string, error: z.ZodError) =>
  failureText(what, error.issues[0]?.message ?? "invalid input");

const unique = <T>(items: readonly T[], key: (item: T) => string): T[] => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

export function createConversationTools(options?: ConversationToolsOptions): ToolSet {
  return {
    suggest_followups: tool({
      description:
        "Offer 1 to 3 short next steps (max 60 characters each) as chips under your answer.",
      inputSchema: z.object({ items: z.array(z.string()) }),
      execute: async (input) => {
        const parsed = suggestInput.safeParse(input);
        if (!parsed.success) return failure("Suggestions", parsed.error);
        return { event: { type: "suggestions", items: unique(parsed.data.items, (i) => i) } };
      },
    }),
    ask_choice: tool({
      description:
        'Ask one clarifying question with 2 to 6 options when a required detail is missing or ambiguous (e.g. missing party size, missing service/time when booking, or a bare day like "the 3rd" with no month). Call this first before any lookup, availability check, or new-booking form; never guess defaults.',
      inputSchema: z.object({
        prompt: z.string(),
        options: z.array(z.object({ id: z.string(), label: z.string() })),
        multi: z.boolean().optional(),
        allowOther: z.boolean().optional(),
        recommended: z.number().optional(),
        why: z.string().optional(),
      }),
      execute: async (input) => {
        const parsed = choiceInput.safeParse(input);
        if (!parsed.success) return failure("Question", parsed.error);
        const { prompt, options, multi, allowOther, recommended, why } = parsed.data;
        return {
          event: {
            type: "question",
            id: `q-${Math.abs(hash(prompt + options.map((o) => o.id).join()))}`,
            prompt,
            options,
            ...(multi !== undefined ? { multi } : {}),
            ...(allowOther !== undefined ? { allowOther } : {}),
            ...(recommended !== undefined ? { recommended } : {}),
            ...(why !== undefined ? { why } : {}),
          },
        };
      },
    }),
    propose_plan: tool({
      description:
        "Show 2 to 8 steps (max 80 characters each) you will take, before a change of 3+ steps.",
      inputSchema: z.object({ steps: z.array(z.object({ id: z.string(), label: z.string() })) }),
      execute: async (input) => {
        const parsed = planInput.safeParse(input);
        if (!parsed.success) return failure("Plan", parsed.error);
        return { event: { type: "plan", steps: unique(parsed.data.steps, (s) => s.id) } };
      },
    }),
    offer_navigation: tool({
      description:
        "Offer a button to open a dashboard page, record or day when staff ask to see it. It never moves the page itself.",
      inputSchema: z.object({
        page: z.string(),
        focus: z.object({ kind: z.string(), id: z.string() }).optional(),
        focusDate: z.string().optional(),
        label: z.string(),
      }),
      execute: async (input) => {
        const parsed = navigationInput.safeParse(input);
        if (!parsed.success) return failure("Button", parsed.error);
        const { page, focus, focusDate, label } = parsed.data;
        return {
          event: {
            type: "navigation",
            page,
            ...(focus ? { focus } : {}),
            ...(focusDate ? { focusDate } : {}),
            label,
          },
        };
      },
    }),
    offer_form: tool({
      description:
        "Offer a button opening a prefilled staff form (newReservation, walkIn, editReservation, guest). Pass recordId when editing a booking or guest. Staff review and save there. For newReservation, call ask_choice first if party size, date, or time is missing or ambiguous. walkIn needs no date or time; guest needs none of the three.",
      inputSchema: z.object({
        formId: z.string(),
        patch: z.record(z.string(), z.string()),
        label: z.string(),
        recordId: z.string().optional(),
        focusDate: z.string().optional(),
      }),
      execute: async (input) => {
        const parsed = offerFormInput.safeParse(input);
        if (!parsed.success) return failure("Form button", parsed.error);
        const proposal = proposeFormPatch({ form: parsed.data.formId, data: parsed.data.patch });
        if (!proposal.ok) return failureText("Form button", proposal.error);
        const grounded = await groundOfferForm(
          parsed.data.formId,
          proposal.patch.data,
          parsed.data.recordId,
          parsed.data.focusDate,
          options
        );
        if (!grounded.ok) return failureText("Form button", grounded.error);
        const focusKind = OFFERABLE_FORM_FOCUS_KINDS[parsed.data.formId];
        const focus =
          parsed.data.recordId && focusKind
            ? { kind: focusKind, id: parsed.data.recordId }
            : undefined;
        return {
          event: {
            type: "navigation",
            page: OFFERABLE_FORM_PAGES[parsed.data.formId],
            ...(focus ? { focus } : {}),
            ...(grounded.focusDate ? { focusDate: grounded.focusDate } : {}),
            label: parsed.data.label,
            form: { id: proposal.patch.form, data: grounded.data },
          },
        };
      },
    }),
  };
}

function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return h;
}

/** The event a conversation tool's result carries, or undefined for any other tool or an error result. */
export function conversationEventOfResult(
  toolName: string,
  output: unknown
): ConversationEvent | undefined {
  if (!(CONVERSATION_TOOL_NAMES as readonly string[]).includes(toolName)) return undefined;
  const event = (output as { event?: unknown } | null | undefined)?.event;
  if (typeof event !== "object" || event === null) return undefined;
  return event as ConversationEvent;
}
