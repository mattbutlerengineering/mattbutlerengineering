/**
 * Chat UI tools (#12048): the model calls one, the runner turns its result into a
 * `suggestions`, `question` or `plan` NDJSON event. The model never writes event JSON.
 * Read-only and chat-only: MCP must not expose them (ADR-052). Strings are model
 * output shown to staff, so lengths are capped here and the client renders text only.
 */
import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import { CHAT_PAGE_NAMES } from "./gen-agent-pages.js";
import { proposeFormPatch } from "./gen-form-fill-tools.js";

export const CONVERSATION_TOOL_NAMES = [
  "suggest_followups",
  "ask_choice",
  "propose_plan",
  "offer_navigation",
  "offer_form",
] as const;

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

/** Forms the app can open prefilled from the chat (#12620), and the page each one lives on. */
const OFFERABLE_FORM_PAGES = { newReservation: "reservations", walkIn: "timeline" } as const;

const offerFormInput = z.object({
  formId: z.enum(["newReservation", "walkIn"]),
  patch: z.record(z.string(), z.string()),
  label: text(60),
});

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

export function createConversationTools(): ToolSet {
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
      description: "Ask one clarifying question with 2 to 6 options when a detail is missing.",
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
        "Offer a button that opens a staff form (newReservation, walkIn) with fields prefilled. Use it for a booking or walk-in instead of a write proposal. Staff review and save in the form; nothing is written here.",
      inputSchema: z.object({
        formId: z.string(),
        patch: z.record(z.string(), z.string()),
        label: z.string(),
      }),
      execute: async (input) => {
        const parsed = offerFormInput.safeParse(input);
        if (!parsed.success) return failure("Form button", parsed.error);
        const proposal = proposeFormPatch({ form: parsed.data.formId, data: parsed.data.patch });
        if (!proposal.ok) return failureText("Form button", proposal.error);
        return {
          event: {
            type: "navigation",
            page: OFFERABLE_FORM_PAGES[parsed.data.formId],
            label: parsed.data.label,
            form: { id: proposal.patch.form, data: proposal.patch.data },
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
