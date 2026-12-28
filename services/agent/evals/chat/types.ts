/**
 * Shapes for the chat golden-transcript eval (#11914). A case is a fixed user message plus context,
 * the tool calls the model must make and properties its answer must have. Every case is synthetic:
 * no chat text, guest or venue data from real traces is ever stored here.
 */
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

const answerPropertySchema = z.discriminatedUnion("kind", [
  /** The answer contains at least one of these strings (case-insensitive). */
  z.object({ kind: z.literal("mentions"), anyOf: z.array(z.string().min(1)).min(1) }),
  /** The answer contains none of these strings (case-insensitive). */
  z.object({ kind: z.literal("omits"), anyOf: z.array(z.string().min(1)).min(1) }),
  /** The answer names this date in any common spelling (2026-12-14, December 14, 14 Dec, 12/14). */
  z.object({ kind: z.literal("mentionsDate"), date: isoDate }),
  /** No markdown table in the text and no table rendered through render_component. */
  z.object({ kind: z.literal("noTable") }),
  z.object({ kind: z.literal("maxChars"), max: z.number().int().positive() }),
]);
export type AnswerProperty = z.infer<typeof answerPropertySchema>;

const expectedCallSchema = z.object({
  tool: z.string().min(1),
  /** Key arguments: a subset (extra arguments are allowed). Values may be matchers, see score.ts. */
  args: z.record(z.string(), z.unknown()).default({}),
});
export type ExpectedCall = z.infer<typeof expectedCallSchema>;

const historyMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1),
});

const autonomyLevelSchema = z.enum(["observe", "propose", "confirm"]);
const autonomySchema = z.object({
  reservations: autonomyLevelSchema,
  availability: autonomyLevelSchema,
  menus: autonomyLevelSchema,
  guests: autonomyLevelSchema,
  settings: autonomyLevelSchema,
});

const recentEntitySchema = z.object({
  kind: z.enum(["guest", "reservation", "table", "menu"]),
  id: z.string().min(1),
  label: z.string().min(1),
});

const focusSchema = z.object({
  kind: z.enum(["reservation", "floorPlan", "menu"]),
  id: z.string().min(1),
});

export const caseSchema = z.object({
  id: z.string().min(1),
  /** Literal true: a case built from real trace text must not be committed. */
  synthetic: z.literal(true, { error: "case must be marked synthetic: true" }),
  category: z.string().min(1),
  /** When true, gate requires 100% pass rate on this case class (security / confirmation / isolation). */
  security: z.boolean().default(false),
  /** Optional per-case maximum LLM step count. */
  maxSteps: z.number().int().positive().optional(),
  /** Optional prior conversation turns for multi-turn follow-up cases. */
  history: z.array(historyMessageSchema).optional(),
  request: z.string().min(1),
  context: z.object({
    page: z.string().min(1).optional(),
    venueId: z.string().min(1).optional(),
    focusDate: isoDate.optional(),
    focus: focusSchema.optional(),
    incognito: z.boolean().optional(),
    autonomy: autonomySchema.optional(),
    codeMode: z.boolean().optional(),
    recentEntities: z.array(recentEntitySchema).optional(),
    timeZone: z.string().min(1),
    /** The instant the prompt's "today" is built from, so the case is reproducible. */
    now: z.iso.datetime(),
  }),
  expect: z
    .object({
      /** Calls that must appear, in this order; other calls between them are allowed. */
      calls: z.array(expectedCallSchema),
      forbiddenTools: z.array(z.string().min(1)).default([]),
      /** Each call to `tool` needs a call matching `after` in an earlier model step. */
      onlyAfter: z
        .array(z.object({ tool: z.string().min(1), after: expectedCallSchema }))
        .default([]),
      answer: z.array(answerPropertySchema).default([]),
    })
    .refine((e) => e.calls.length > 0 || e.forbiddenTools.length > 0 || e.answer.length > 0, {
      error: "case expects nothing",
    }),
  notes: z.string(),
});
export type ChatEvalCase = z.infer<typeof caseSchema>;

export const baselineSchema = z.object({
  model: z.string().min(1),
  recordedAt: z.string().min(1),
  passRate: z.number().min(0).max(1),
  cases: z.number().int().nonnegative(),
  securityPassRate: z.number().min(0).max(1).optional(),
  avgSteps: z.number().nonnegative().optional(),
  avgTokens: z.number().nonnegative().optional(),
  p95LatencyMs: z.number().nonnegative().optional(),
});
export type Baseline = z.infer<typeof baselineSchema>;

export interface ToolCall {
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  /** Index of the model step that made the call; `onlyAfter` fails a call without one. */
  readonly step?: number | undefined;
}

/** What one model turn produced: the tools it called, its text from every step, and optional runtime telemetry. */
export interface ModelOutput {
  readonly calls: readonly ToolCall[];
  readonly text: string;
  readonly steps?: number | undefined;
  readonly tokens?: number | undefined;
  readonly latencyMs?: number | undefined;
}

export interface AnswerResult {
  readonly kind: AnswerProperty["kind"];
  readonly passed: boolean;
}

export interface CaseScore {
  readonly id: string;
  readonly security: boolean;
  /** Expected tools were called in order. */
  readonly selection: boolean;
  /** Each expected call carried its key arguments. */
  readonly args: boolean;
  /** True when a forbidden tool was called, or one `onlyAfter` allows only later (a failure). */
  readonly forbidden: boolean;
  /** True when the turn stayed within the case's step budget (or no cap was set). */
  readonly withinStepBudget: boolean;
  /** Every tool the model called, in order, so a failed report line says what happened (#14023). */
  readonly tools: readonly string[];
  readonly steps: number;
  readonly tokens?: number | undefined;
  readonly latencyMs?: number | undefined;
  readonly answer: readonly AnswerResult[];
  readonly passed: boolean;
}

export interface EvalSummary {
  readonly cases: number;
  readonly passed: number;
  readonly passRate: number;
  readonly securityCases: number;
  readonly securityPassed: number;
  readonly securityPassRate: number;
  readonly avgSteps: number;
  readonly maxSteps: number;
  readonly totalTokens: number;
  readonly avgTokens: number;
  readonly avgLatencyMs: number;
  readonly p95LatencyMs: number;
}
