/// <reference types="@fastify/rate-limit" />
// Import directly from catalog (not index) to avoid pulling in registry.tsx (browser-only)
import { catalog, validateSpec } from "@mbe/rialto-catalog/catalog";
import { VisibilityConditionStrictSchema } from "@json-render/core";
import { tool } from "ai";
import { z } from "zod";
import { createGenRoute } from "./gen-route-factory.js";
import type { GenStreamEvent } from "./gen-runner.js";
import { GEN_PROMPT_MAX_CHARS } from "./gen-prompt-limit.js";

// catalog.prompt() documents the components/props (kept) but also instructs
// the model to emit raw JSONL RFC-6902 patch text (@json-render/core's
// default text protocol) — irrelevant here since toolChoice below forces a
// structured render_component call instead. This addendum overrides that
// with the actual FlatElement contract flatToTree needs: `key` identifies an
// element, `parentKey` links it to its parent (omitted/null for the root).
const RENDER_TOOL_INSTRUCTIONS =
  "Ignore any instructions above about emitting JSONL patch text — for this " +
  "request, call the render_component tool exactly once with the complete " +
  "list of elements. Each element needs a unique `key` (not `id`) and, for " +
  "every element except the root, a `parentKey` set to its parent's `key` " +
  "(omit `parentKey` on the root element). Do not give elements a `children` " +
  "array of keys — the tree is assembled purely from `parentKey` links. An " +
  "element's own words go in its text or label prop. Do not use $state, " +
  "$bindState, or $item inside component props; this playground has no state " +
  "store, so a state binding does not render. Put literal values in props. " +
  "For Table and DataTable, inline at most 12 representative rows in data " +
  "even when the user asked for more, and set emptyMessage. For a trend over " +
  "time use BarChart with data as {label, value} points, not a paragraph of " +
  "numbers. There is no LineChart. Negative and missing chart values are " +
  "still BarChart points. Dialog open must be false; a button beside the " +
  "dialog opens it, and a button inside it closes it. Do not set open true. " +
  "For a picture, emit an Image element with src and alt — never an empty " +
  "Stack. Button text goes in the label prop. Checkbox labels must be 80 " +
  "characters or fewer. Peer cards such as pricing tiers belong in one Stack " +
  "with direction row; do not place the last card outside that row.";

// Memoize catalog prompt at module load — avoid re-generating per request
const SYSTEM_PROMPT = `${catalog.prompt()}\n\n${RENDER_TOOL_INSTRUCTIONS}`;

const GenUiBodySchema = z.object({
  // createRefinementPrompt (apps/gen) embeds the entire existing spec JSON in
  // the prompt when refining — a modest real spec easily exceeds a few KB.
  prompt: z.string().min(1).max(GEN_PROMPT_MAX_CHARS),
  context: z.record(z.string(), z.unknown()).optional(),
  // Point-and-refine: regenerate only the subtree rooted at this element.
  target: z
    .object({ key: z.string().min(1).max(200), type: z.string().min(1).max(200) })
    .optional(),
});

type GenUiBody = z.infer<typeof GenUiBodySchema>;

function scopedInstruction(target: { key: string; type: string }): string {
  return (
    `Scope: regenerate ONLY the replacement subtree for the selected ${target.type} element. ` +
    `Its root element MUST use key === ${JSON.stringify(target.key)} and omit \`parentKey\`. ` +
    "Use only catalog components, emit exactly one root, and keep every change within that subtree."
  );
}

const serializeElement = (event: GenStreamEvent) =>
  event.type === "element" ? event.element : undefined;

/**
 * Per-request guard for target mode: the first emitted element must carry
 * target.key and no second root (no parentKey) may follow. Throwing fails the
 * run through the factory's 502 path instead of streaming a bad subtree.
 */
function createTargetGuard(targetKey: string) {
  let seen = 0;
  return (event: GenStreamEvent): unknown => {
    const raw = serializeElement(event);
    if (raw === undefined) return undefined;
    // The render_component input schema guarantees this shape at runtime.
    const element = raw as { key: string; parentKey?: string | null };
    if (seen === 0 && element.key !== targetKey) {
      throw new Error(`Subtree root key "${element.key}" does not match target "${targetKey}"`);
    }
    if (seen > 0 && element.parentKey == null) {
      throw new Error("Subtree generation emitted a second root element");
    }
    seen += 1;
    return element;
  };
}

/**
 * Whether the streamed elements pass the catalog check apps/gen applies. A run
 * that fails it must not be cached: the same prompt would replay the same broken
 * UI, to every user, without asking the model again. Stricter than the client,
 * which repairs some shapes first: those are only regenerated, never replayed.
 */
function isCatalogValid(lines: readonly unknown[]): boolean {
  // The render_component input schema guarantees this shape at runtime.
  const elements = lines as readonly {
    key: string;
    parentKey?: string | null;
    type: string;
    props?: Record<string, unknown>;
    visible?: unknown;
  }[];
  // The tree @json-render/react's flatToTree builds in the client.
  const childrenOf = (key: string) =>
    elements.filter((element) => element.parentKey === key).map((element) => element.key);
  return validateSpec({
    root: elements.filter((element) => !element.parentKey).at(-1)?.key ?? "",
    elements: Object.fromEntries(
      elements.map(({ key, type, props, visible }) => [
        key,
        { type, props, visible, children: childrenOf(key) },
      ])
    ),
  }).success;
}

// A single, side-effect-free render tool — unlike gen-agent's tool set, this
// route never touches reservations/guests/tables, so it's safe to expose to
// the public gen playground (apps/gen) with only a prompt as input.
// Built lazily (per-request, like gen-agent-tools.ts's createAgentTools)
// rather than at module scope, so importing this route never calls the AI
// SDK's tool() helper as a side effect of buildApp().
//
// Schema matches @json-render/core's FlatElement (key/parentKey/type/props/
// visible) — NOT id/children. flatToTree's real implementation keys strictly
// on `key`/`parentKey`; an id/children shape silently collapses into a
// `{root: undefined}` empty tree (#5714 review).
//
// `visible` uses the real VisibilityCondition type (boolean | condition
// object | condition array — see @json-render/core), not a plain boolean:
// catalog.prompt() itself teaches the model object-valued conditions (state/
// item/index comparisons, $and/$or composition) as part of the render
// contract, so a boolean-only schema would reject exactly the shape the
// model is instructed to produce (#5720 review).
//
// The AI SDK sends the input side of a schema as JSON Schema. json-render's own
// condition schema has custom checks that cannot be written that way, so it only
// checks what the model returns, behind a plain input shape (#14913).
const conditionInput = z.record(z.string(), z.unknown());
const visibleSchema = z
  .union([z.boolean(), conditionInput, z.array(conditionInput)])
  .transform((visible): unknown => visible)
  .pipe(VisibilityConditionStrictSchema);

function createRenderComponentTool() {
  return tool({
    description:
      "Render the generated UI as a tree of rialto catalog components. Call once with the complete list of elements.",
    inputSchema: z.object({
      elements: z.array(
        z.object({
          key: z.string(),
          parentKey: z.string().nullable().optional(),
          type: z.string(),
          props: z.record(z.string(), z.unknown()).optional(),
          visible: visibleSchema.optional(),
        })
      ),
    }),
    execute: async () => ({ rendered: true }),
  });
}

/**
 * POST /api/gen/ui — the gen playground's generation endpoint
 * (apps/gen/src/pages/usePlaygroundSession.ts -> useGenStream).
 *
 * Streams NDJSON where each line is a flat element (`{key, parentKey, type,
 * props}`) with no envelope — that's the contract useGenStream's
 * streamNDJSON + flatToTree expect. This differs from gen-agent's NDJSON
 * (which wraps every event as `{type, ...}` for the chat-envelope contract
 * useChatStream/ChatPanel consume) — the two are not interchangeable.
 *
 * Framing, error handling (502 on runner failure) and the zero-output guard
 * (a run that emits no elements is a failure, not an empty 200) are owned by
 * the shared gen-route-factory.
 */
export const genUiRoutes = createGenRoute({
  path: "/api/gen/ui",
  costLogLabel: "gen-ui cost log",
  // Per-user cap — matches gen-agent's per-route rate limit pattern.
  rateLimit: { max: 20, timeWindow: "1 hour" },
  schema: GenUiBodySchema,
  streamFormat: "ndjson",
  maxSteps: 1,
  systemPrompt: SYSTEM_PROMPT,
  // Force the tool call — without this, the model may just answer with text
  // (ignoring the tool entirely) and the route would stream zero elements.
  toolChoice: { type: "tool", toolName: "render_component" },
  // Safe here specifically because maxSteps is 1: there is no later step for
  // ai@7 to retry the tool call on, so a tool-error can only ever mean the
  // generation failed outright. gen-agent (maxSteps 5) must NOT set this.
  failOnToolError: true,
  isCacheable: isCatalogValid,
  toMessages: ({ prompt, context, target }: GenUiBody) => [
    {
      role: "user",
      content: [
        prompt,
        context ? `Context: ${JSON.stringify(context)}` : undefined,
        target ? scopedInstruction(target) : undefined,
      ]
        .filter((part) => part !== undefined)
        .join("\n\n"),
    },
  ],
  createEventSerializer: ({ target }: GenUiBody) =>
    target ? createTargetGuard(target.key) : serializeElement,
  getTools: () => ({ render_component: createRenderComponentTool() }),
});
