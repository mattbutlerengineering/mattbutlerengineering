import { Output, streamText, stepCountIs } from "ai";
import type { UndoReport } from "./gen-undo-window.js";
import { createDeadEndConfirmGuard, NOTHING_PROPOSED_NOTICE } from "./gen-dead-end-confirm.js";
import type { ActionRequestEvent, FloorPlanProposalEvent, ResourceCardEvent } from "@mbe/types";
import { genLanguageModel, genProviderOptions, type GenProviderId } from "./gen-provider.js";
// Permission policy sourced from agent-core — not duplicated here (security requirement).
// Import the dedicated subpath so gen-agent route tests do not pull in the full agent runtime.
import {
  BLOCKED_TOOLS as GEN_BLOCKED_TOOLS,
  isBashCommandBlocked as genIsBashCommandBlocked,
} from "@mbe/agent-core/gen-permissions";
import {
  flattenSystemPrompt,
  genSystemInstructions,
  type GenSystemPromptInput,
} from "./gen-stream.js";
import { PROPOSE_PATCH_TOOL } from "./gen-onboarding-tools.js";
import { PROPOSE_FLOOR_PLAN_TOOL } from "./gen-agent-floor-plan-proposal.js";
import { completeJsonElements } from "./gen-json-elements.js";
import { catalog } from "@mbe/rialto-catalog/catalog";
import { describeFields, type ProposalContext } from "./gen-field-descriptors.js";
import type { DescribeProposal } from "./gen-proposal-context.js";
import { describeReadResult } from "./gen-read-cards.js";
import {
  CONVERSATION_TOOL_NAMES,
  conversationEventOfResult,
  type ConversationEvent,
} from "./gen-agent-conversation-tools.js";
import {
  MEMORY_TOOL_NAMES,
  memoryEventOfResult,
  type MemoryUpdatedEvent,
} from "./gen-agent-memory-tools.js";
import { KNOWLEDGE_TOOL_NAMES } from "./gen-agent-knowledge-tools.js";
import { genTelemetryOptions } from "./gen-telemetry.js";
import type { SavedSteps } from "./gen-tool-support.js";
import { outcomeOfResult } from "./gen-write-outcome.js";
import {
  createComponentCallScrubber,
  createHtmlFormScrubber,
  createJsonElementsScrubber,
  createRestatementFilter,
  createStepJoiner,
} from "./gen-text-scrub.js";

/** No-write patch tools and the stream event each one's accepted result becomes. */
const PATCH_TOOL_EVENTS: Readonly<Record<string, "onboarding_patch" | "form_patch">> = {
  [PROPOSE_PATCH_TOOL]: "onboarding_patch",
  propose_form_patch: "form_patch",
};

/**
 * What a write tool looked up for its proposal (table options, a booking's label). A tool
 * that can't look it up still gets its proposal: the write is checked again when it runs.
 */
async function proposalContextOf(
  tools: Record<string, unknown>,
  toolName: string,
  input: unknown
): Promise<ProposalContext | undefined> {
  const describe = (tools[toolName] as { describeProposal?: DescribeProposal } | undefined)
    ?.describeProposal;
  if (!describe) return undefined;
  try {
    return await describe(toolName, input);
  } catch {
    return undefined;
  }
}

/**
 * The write did not go through, or may not have. A migrated family says so in `outcome`
 * (#11647), where a write that found nothing to change is no failure; any other result is a
 * failure when it is shaped `{ error: string }`.
 */
export function resultReportsFailure(output: unknown): boolean {
  const outcome = outcomeOfResult(output);
  if (outcome) return outcome !== "saved" && !resultReportsUnchanged(output);
  return (
    typeof output === "object" &&
    output !== null &&
    typeof (output as { error?: unknown }).error === "string"
  );
}

/**
 * The write tool could not confirm its save: the change may have gone through. A family
 * not yet on `outcome` says so with `unsure: true` (set by `unsureFailure`).
 */
export function resultReportsUnsureSave(output: unknown): boolean {
  const outcome = outcomeOfResult(output);
  if (outcome) return outcome === "unsure";
  return resultReportsFailure(output) && (output as { unsure?: unknown }).unsure === true;
}

/** The failure says this card can never send its action again (#11510). */
export function resultReportsWontResend(output: unknown): boolean {
  return resultReportsFailure(output) && (output as { wontResend?: unknown }).wontResend === true;
}

/** A write held for the user's confirmation: nothing ran. */
function resultAwaitsConfirmation(output: unknown): boolean {
  return (output as { pendingConfirmation?: unknown } | null)?.pendingConfirmation === true;
}

/** A write that found nothing to change, so wrote nothing. */
function resultReportsUnchanged(output: unknown): boolean {
  return (output as { unchanged?: unknown } | null)?.unchanged === true;
}

/** The undo report a saved write carries (#12049), passed through to the client untouched. */
function undoOfResult(output: unknown): UndoReport | undefined {
  const { undo } = (output ?? {}) as { undo?: unknown };
  return typeof undo === "object" && undo !== null ? (undo as UndoReport) : undefined;
}

/** What an earlier step of the same write already saved, when the result reports failure. */
export function savedOfResult(output: unknown): string | undefined {
  if (!resultReportsFailure(output)) return undefined;
  const { saved } = output as { saved?: unknown };
  return typeof saved === "string" ? saved : undefined;
}

/** The same steps as data, when the tool sent them. */
function savedStepsOfResult(output: unknown): SavedSteps | undefined {
  if (savedOfResult(output) === undefined) return undefined;
  const { savedSteps } = output as { savedSteps?: unknown };
  return typeof savedSteps === "object" && savedSteps !== null ? savedSteps : undefined;
}

/** The per-field errors a write tool's gate returned for invalid edited input, if any. */
function fieldErrorsOfResult(output: unknown): Record<string, string> | undefined {
  const errors = (output as { fieldErrors?: unknown } | null | undefined)?.fieldErrors;
  return typeof errors === "object" && errors !== null
    ? (errors as Record<string, string>)
    : undefined;
}

// ── Public types ──────────────────────────────────────────────────────

export type GenStreamEvent =
  | { readonly type: "text"; readonly content: string }
  | { readonly type: "element"; readonly element: unknown }
  | Readonly<ActionRequestEvent>
  | Readonly<ResourceCardEvent>
  | FloorPlanProposalEvent
  | ConversationEvent
  | MemoryUpdatedEvent
  | {
      readonly type: "tool_status";
      readonly tool: string;
      readonly status: "running" | "complete";
      /** Set on `complete` when the tool's own result reports a failure (`{ error }`), so a client does not treat the write as done. */
      readonly failed?: true;
      /** Set with `failed` when the write's save could not be confirmed: it may have gone through. */
      readonly unsure?: true;
      /** Set with `failed` when the action is on record, so the card can never send it again. */
      readonly wontResend?: true;
      /** Set with `failed` when the tool's result names what an earlier step already saved. */
      readonly saved?: string;
      /** `saved` as data, for a client that words the steps itself. */
      readonly savedSteps?: SavedSteps;
      /** Set on `complete` when a write was only proposed: it awaits confirmation and did not run. */
      readonly pending?: true;
      /** Set on `complete` when a write ran but found nothing to change. */
      readonly unchanged?: true;
      /** Set on `complete` when a write saved: the change to undo and when that closes, or why it can't be undone. */
      readonly undo?: UndoReport;
      /** Flat ISO expiry matching Rialto `useChatStream` when `undo` is reversible. */
      readonly undoableUntil?: string;
    }
  | {
      /** A validated, client-applied onboarding patch (no server write); `patch` is `{ step, data }`. */
      readonly type: "onboarding_patch";
      readonly patch: unknown;
    }
  | {
      /** A validated, client-applied form patch (no server write); `patch` is `{ form, data }`. */
      readonly type: "form_patch";
      readonly patch: unknown;
    }
  | {
      readonly type: "permission_denied";
      readonly toolName: string;
      readonly reason: string;
    };

export interface GenFinishPayload {
  readonly usage: { readonly inputTokens?: number; readonly outputTokens?: number };
  readonly providerMetadata: unknown;
  readonly finishReason?: string;
}

export type ActiveToolSelector = (
  steps: ReadonlyArray<{
    readonly toolCalls: ReadonlyArray<{ readonly toolName: string; readonly input?: unknown }>;
  }>
) => readonly string[];

export interface GenRunnerConfig {
  readonly systemPrompt: GenSystemPromptInput;
  /** Vendor that serves `modelId`. Omit for Anthropic. */
  readonly provider?: GenProviderId;
  readonly modelId: string;
  /** Output-token ceiling per model call; hitting it fails the run (never a partial result). */
  readonly maxOutputTokens: number;
  readonly maxSteps: number;
  /** Tool names to offer on the step after `steps`; every tool when unset. */
  readonly getActiveTools?: ActiveToolSelector;
  readonly onFinish?: (payload: GenFinishPayload) => Promise<void>;
  /**
   * Forces a specific tool call (e.g. `{ type: "tool", toolName: "render_component" }`)
   * instead of leaving tool use to the model's discretion. Omit to keep the
   * provider's default ("auto") behavior — existing callers are unaffected.
   */
  readonly toolChoice?: { readonly type: "tool"; readonly toolName: string };
  /**
   * When true, a `tool-error` part (schema-invalid tool input) throws
   * immediately instead of letting it pass. Only safe when maxSteps === 1
   * (no possible retry) — gen-ui sets this. With maxSteps > 1, ai@7's own
   * multi-step loop resends the tool error to the model and can recover on a
   * later step via the SAME fullStream; throwing unconditionally there would
   * kill the turn before that recovery ever runs (verified against the real
   * SDK — gen-agent regressed this way when the throw was unconditional).
   * Leave unset for any runner where maxSteps > 1.
   */
  readonly failOnToolError?: boolean;
  /** Names the run in AI SDK telemetry (Langfuse, #11168). */
  readonly telemetryFunctionId?: string;
}

/** Tool names that require user confirmation before execution. */
export const GEN_WRITE_TOOL_NAMES = [
  "create_reservation",
  "modify_reservation",
  "cancel_reservation",
  "seat_walk_in",
  "update_table_status",
  "change_tonight_availability",
  "end_tonight_change",
  "undo_availability_change",
  "close_dates",
  "set_special_hours",
  "reopen_closure",
  "close_repeating_days",
  "set_regular_hours",
  "pause_online_booking",
  "resume_online_booking",
  "pause_tables",
  "resume_tables",
  "update_venue_settings",
  "update_venue_profile",
  "add_guest",
  "update_guest",
  "add_guest_note",
  "send_win_back",
  "add_to_waitlist",
  "notify_waitlist_party",
  "seat_waitlist_party",
  "remove_from_waitlist",
  "set_menu_item_availability",
  "update_menu_item",
  "create_menu",
  "reorder_menu_sections",
  "reorder_menu_items",
  "activate_floor_plan",
  "seat_reservation",
  "mark_no_show",
  "approve_autopilot_move",
  "send_recovery_reply",
] as const;

/**
 * Tool names that run at once with no confirmation (#11330). Every chat tool is
 * declared here or in {@link GEN_WRITE_TOOL_NAMES}; one declared in neither is
 * held for confirmation, so a new tool fails closed. Pinned by gen-tool-access.test.ts.
 */
export const GEN_READ_TOOL_NAMES = [
  "check_availability",
  "check_booking_time",
  "lookup_reservation",
  "search_guests",
  "get_table_status",
  "list_today_reservations",
  "render_component",
  ...CONVERSATION_TOOL_NAMES,
  ...MEMORY_TOOL_NAMES,
  ...KNOWLEDGE_TOOL_NAMES,
  "list_tonight_changes",
  "list_upcoming_changes",
  "explain_availability",
  "list_closures",
  "get_venue_settings",
  "list_lapsing_guests",
  "list_waitlist",
  "list_menus",
  "get_menu",
  // Dry-run only: it proposes floor plan ops and changes nothing.
  "propose_floor_plan_changes",
  "list_floor_plans",
  "get_deposit_status",
  "get_night_summary",
  "get_autopilot_suggestions",
  "get_turned_away_demand",
  "estimate_added_seating",
  "get_briefing",
  "get_tonight_overview",
  "get_group_tonight_overview",
  "get_guest_dossier",
  "inspect_ref",
  "draft_recovery_reply",
] as const;

/** Set form of {@link GEN_WRITE_TOOL_NAMES}, shared so callers never build their own copy. */
export const GEN_WRITE_TOOLS: ReadonlySet<string> = new Set(GEN_WRITE_TOOL_NAMES);

export type GenToolMap = Record<string, unknown>;
export type GenEventCallback = (event: GenStreamEvent) => Promise<void>;

export interface GenRunner {
  run(
    messages: ReadonlyArray<{ role: "user" | "assistant"; content: string }>,
    tools: GenToolMap,
    onEvent: GenEventCallback,
    /** Aborts the model call, e.g. when the client disconnects mid-stream. */
    signal?: AbortSignal
  ): Promise<void>;
}

// ── Implementation ────────────────────────────────────────────────────

/**
 * Create a GenRunner that owns streaming, tool dispatch, and permission policy
 * for lightweight generation tasks (no worktree / PR phases).
 *
 * Permission policy comes from @mbe/agent-core (gen-permissions.ts) — never
 * duplicated here. This is a security requirement: one authoritative source
 * for all blocked tools and bash patterns.
 */
export function createGenRunner(config: GenRunnerConfig): GenRunner {
  return {
    async run(messages, tools, onEvent, signal) {
      // A forced render_component call is one call holding the whole tree.
      const singleRender = config.toolChoice?.toolName === "render_component";
      // Through function calling, Gemini fills only the props the catalog
      // declares (live 2026-11-12: a Button with no label, a DataList with
      // `items: null`). As JSON text it writes whole props, which is also the
      // mode the 2026-10-22 bake-off measured, so a forced render on google
      // asks for the same payload as JSON text and no tool is offered.
      const jsonRender = isJsonRender(config);
      const result = streamText({
        model: genLanguageModel(config.provider ?? "anthropic", config.modelId),
        abortSignal: signal,
        // System prompt goes through `instructions` — ai@7 rejects system-role
        // entries inside `messages` (see genSystemInstructions).
        instructions: genSystemInstructions(genRunnerSystemPromptInput(config)),
        messages: [...messages],
        tools: jsonRender ? undefined : (tools as Parameters<typeof streamText>[0]["tools"]),
        toolChoice: jsonRender ? undefined : config.toolChoice,
        output: jsonRender ? Output.json() : undefined,
        stopWhen: stepCountIs(config.maxSteps),
        // #11132/#11183: unless a step proposed a write/patch, the last step must answer
        // in text (stepCountIs would otherwise end the run on panels or reads with no
        // closing sentence); after a proposal, leave it alone so a final call is not dropped.
        prepareStep:
          config.maxSteps > 1 && !config.toolChoice
            ? ({ stepNumber, steps }) => {
                // #11378: only the tools this run needs are sent, when the route scopes them.
                const active = config.getActiveTools?.(steps);
                if (active && active.length === 0) {
                  return { toolChoice: "none" as const };
                }
                const scoped = active ? { activeTools: [...active] } : undefined;
                const stop = askedQuestionStop(steps);
                if (stop) return stop;
                if (stepNumber !== config.maxSteps - 1 || steps.some(stepShowedOutput)) {
                  return scoped;
                }
                // Only proposals stay on offer: the model may still propose a write on
                // this step or answer in text, but cannot spend it on reads or panels.
                const proposalTools = (active ?? Object.keys(tools)).filter(isProposalTool);
                return proposalTools.length > 0
                  ? { activeTools: [...proposalTools] }
                  : { toolChoice: "none" as const };
              }
            : undefined,
        maxOutputTokens: config.maxOutputTokens,
        providerOptions: genProviderOptions(config.provider ?? "anthropic"),
        telemetry: genTelemetryOptions(config.telemetryFunctionId),
        onFinish: config.onFinish
          ? async ({ usage, providerMetadata, finishReason }) => {
              await config.onFinish!({ usage, providerMetadata, finishReason });
            }
          : undefined,
      });

      // Text from a later step (after a tool call) would otherwise run straight
      // on from the previous step's: "…for 2 people:Monday's slots…" (F29).
      let renderJson = "";
      let renderEmitted = 0;
      let trackingRender = false;
      // Inputs of this run's tool calls, to re-ask a write with its edited values.
      const callInputs = new Map<string, unknown>();
      // Cards already shown this run, so an identical repeat read adds no second panel.
      const shownCards = new Set<string>();
      // F36: a model that writes a component call as prose must not show it.
      const scrubber = createComponentCallScrubber({ knownNames: catalogComponentNames() });
      // #13619: strip hallucinated raw HTML <form ...> blocks from streamed text.
      const formScrubber = createHtmlFormScrubber();
      // #13621: strip hallucinated raw {"elements": [...]} JSON specs from streamed text.
      const jsonScrubber = createJsonElementsScrubber();
      // #13618: once ask_choice emits a question, suppress any write proposal later in this turn.
      let questionAsked = false;
      const suppressedWriteIds = new Set<string>();
      // F35: a later step must not restate a sentence an earlier step already showed.
      const restatements = createRestatementFilter();
      // F29: each step's text starts on its own paragraph.
      const joiner = createStepJoiner();
      // #11178: a "confirm or cancel" reply with no proposal behind it.
      const deadEnd = createDeadEndConfirmGuard();
      const emitText = async (clean: string) => {
        const content = joiner.push(clean);
        deadEnd.text(content);
        if (content !== "") await onEvent({ type: "text", content });
      };
      // Gemini sometimes answers a forced call with several parallel calls that
      // repeat element keys (2 of 6 live runs, 2026-11-12); only the first is rendered.
      let firstRenderId: string | undefined;
      const isExtraRender = (id: string) =>
        singleRender && firstRenderId !== undefined && id !== firstRenderId;
      for await (const event of result.fullStream) {
        if (event.type === "tool-input-start" && event.toolName === "render_component") {
          if (isExtraRender(event.id)) continue;
          firstRenderId ??= event.id;
          trackingRender = true;
          renderJson = "";
          renderEmitted = 0;
        } else if (event.type === "tool-input-delta" && isExtraRender(event.id)) {
          continue;
        } else if (event.type === "tool-input-delta" && trackingRender) {
          renderJson += event.delta;
          const ready = completeJsonElements(renderJson);
          for (const element of ready.slice(renderEmitted)) {
            await onEvent({ type: "element", element });
          }
          renderEmitted = ready.length;
        } else if (event.type === "text-delta" && jsonRender) {
          renderJson += event.text;
          const ready = completeJsonElements(renderJson);
          for (const element of ready.slice(renderEmitted)) {
            // No tool input schema checks this path, so the shape is checked here.
            if (!isKeyedElement(element)) {
              throw new Error("gen output invalid: element without a string key and type");
            }
            await onEvent({ type: "element", element });
          }
          renderEmitted = ready.length;
        } else if (event.type === "text-delta") {
          await emitText(
            restatements.push(jsonScrubber.push(formScrubber.push(scrubber.push(event.text))))
          );
        } else if (event.type === "finish-step" && event.finishReason !== "length") {
          // A call cut off in this step must not swallow the next step's prose.
          await emitText(
            restatements.push(
              jsonScrubber.push(formScrubber.push(scrubber.reset()) + formScrubber.reset()) +
                jsonScrubber.reset()
            ) + restatements.endStep()
          );
          joiner.endStep();
        } else if (event.type === "tool-call") {
          if (event.toolName === "render_component") {
            if (isExtraRender(event.toolCallId)) continue;
            firstRenderId ??= event.toolCallId;
          }
          if (questionAsked && GEN_WRITE_TOOLS.has(event.toolName)) {
            suppressedWriteIds.add(event.toolCallId);
            continue;
          }
          const already =
            trackingRender && event.toolName === "render_component" ? renderEmitted : 0;
          callInputs.set(event.toolCallId, event.input);
          const rejected = await handleToolCall(event, onEvent, already, tools);
          // A rejected call is not a dropped one: the model was told why and may just ask.
          if (GEN_WRITE_TOOLS.has(event.toolName) && !rejected) {
            deadEnd.writeCall(event.invalid === true);
          }
          if (event.toolName === "render_component") trackingRender = false;
        } else if (event.type === "tool-result") {
          if (suppressedWriteIds.has(event.toolCallId)) continue;
          const patchType = PATCH_TOOL_EVENTS[event.toolName];
          if (patchType !== undefined) {
            const out = event.output as { ok?: boolean; patch?: unknown } | undefined;
            if (out?.ok === true) await onEvent({ type: patchType, patch: out.patch });
          }
          if (event.toolName === PROPOSE_FLOOR_PLAN_TOOL) {
            const out = event.output as
              { ok?: boolean; proposal?: FloorPlanProposalEvent["proposal"] } | undefined;
            if (out?.ok === true && out.proposal) {
              await onEvent({ type: "floor_plan_proposal", proposal: out.proposal });
              // The panel is something to act on, so a "confirm or cancel" reply is not a dead end.
              deadEnd.writeCall(false);
            }
          }
          const fieldErrors = fieldErrorsOfResult(event.output);
          if (fieldErrors && GEN_WRITE_TOOLS.has(event.toolName)) {
            // Edited input failed validation: show the proposal again, errors on their fields.
            const input =
              (event.output as { toolInput?: unknown }).toolInput ??
              callInputs.get(event.toolCallId);
            const fields = describeFields(
              event.toolName,
              (tools[event.toolName] as { inputSchema?: unknown } | undefined)?.inputSchema,
              input,
              undefined,
              fieldErrors,
              await proposalContextOf(tools, event.toolName, input)
            );
            await onEvent({
              type: "action_request",
              actionId: event.toolCallId,
              toolName: event.toolName,
              toolInput: input,
              ...(fields ? { fields } : {}),
            });
          }
          const card = describeReadResult(event.toolName, event.output);
          // #11183: a model that repeats a read shows the same panel again; one is enough.
          const cardKey = card ? `${event.toolName}:${JSON.stringify(card)}` : undefined;
          if (card && cardKey !== undefined && !shownCards.has(cardKey)) {
            shownCards.add(cardKey);
            await onEvent({
              type: "resource_card",
              cardId: event.toolCallId,
              toolName: event.toolName,
              ...card,
            });
          }
          const conversationEvent = conversationEventOfResult(event.toolName, event.output);
          if (conversationEvent) {
            if (conversationEvent.type === "question") questionAsked = true;
            await onEvent(conversationEvent);
          }
          const memoryEvent = memoryEventOfResult(event.toolName, event.output);
          if (memoryEvent) await onEvent(memoryEvent);
          if (event.toolName === "load_tools") continue;
          const saved = savedOfResult(event.output);
          const savedSteps = savedStepsOfResult(event.output);
          const undo = undoOfResult(event.output);
          const undoableUntil = undo && "expiresAt" in undo ? undo.expiresAt : undefined;
          await onEvent({
            type: "tool_status",
            tool: event.toolName,
            status: "complete",
            ...(resultReportsFailure(event.output) ? { failed: true as const } : {}),
            ...(resultReportsUnsureSave(event.output) ? { unsure: true as const } : {}),
            ...(resultReportsWontResend(event.output) ? { wontResend: true as const } : {}),
            ...(saved !== undefined ? { saved } : {}),
            ...(savedSteps ? { savedSteps } : {}),
            ...(resultAwaitsConfirmation(event.output) ? { pending: true as const } : {}),
            ...(resultReportsUnchanged(event.output) ? { unchanged: true as const } : {}),
            ...(undo ? { undo } : {}),
            ...(undoableUntil ? { undoableUntil } : {}),
          });
        } else if (
          (event.type === "finish-step" || event.type === "finish") &&
          event.finishReason === "length"
        ) {
          // The output-token cap truncated the response (thinking tokens
          // count against it). Fail rather than hand the client a partial
          // element list; the route factory's error path logs this message.
          throw new Error(
            `gen output truncated: hit maxOutputTokens (${config.maxOutputTokens}) cap`
          );
        } else if (event.type === "error") {
          // ai@7 does not throw on a failed model call (e.g. 529/401) — it
          // yields this part and completes the stream normally. Without this,
          // the loop just finishes: the caller sees a clean return and zero
          // events, indistinguishable from "nothing to generate" rather than
          // "the call failed". Always fatal — there is no recovery from a
          // failed model call.
          throw toError(event.error);
        } else if (event.type === "tool-error" && config.failOnToolError) {
          // Unlike `error`, a `tool-error` (schema-invalid tool input) is
          // NOT always fatal: with maxSteps > 1, ai@7 resends it to the model
          // and a later step can recover on this same fullStream. Only throw
          // when the caller has said no retry is possible (see
          // GenRunnerConfig.failOnToolError).
          throw toError(event.error);
        }
      }
      await emitText(
        restatements.push(
          jsonScrubber.push(formScrubber.push(scrubber.flush()) + formScrubber.flush()) +
            jsonScrubber.flush()
        ) + restatements.flush()
      );
      if (deadEnd.deadEnded()) {
        await onEvent({ type: "text", content: `\n\n${NOTHING_PROPOSED_NOTICE}` });
      }
      // A tool call arrives whole or as a tool-error; JSON text can stop
      // mid-document on a stop other than `length`. The elements seen so far
      // must not pass (and be cached) as the whole tree. No text at all is
      // left to the route's zero-output guard.
      if (jsonRender && renderJson.trim() !== "" && !isCompleteRender(renderJson, renderEmitted)) {
        throw new Error("gen output invalid: incomplete JSON document");
      }
    },
  };
}

/**
 * #13618: once ask_choice asks a clarifying question, answer in text without proposing writes
 * on guessed values. The chat eval applies this same rule (#14095), so the two cannot drift.
 */
export function askedQuestionStop(
  steps: ReadonlyArray<Parameters<typeof stepAskedQuestion>[0]> | undefined
): { readonly toolChoice: "none" } | undefined {
  return steps?.some(stepAskedQuestion) ? { toolChoice: "none" } : undefined;
}

function stepAskedQuestion(step: {
  readonly toolCalls: ReadonlyArray<{ readonly toolName: string; readonly toolCallId?: string }>;
  readonly toolResults?: ReadonlyArray<{ readonly toolCallId: string; readonly output?: unknown }>;
}): boolean {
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

/**
 * True when a finished step proposed a write or patch: its confirm bar is the turn's
 * answer, so the last step must stay free to finish it. Panels (render calls) and an
 * opening sentence are not an answer (#11183), so they do not count.
 */
function stepShowedOutput(step: {
  readonly toolCalls: ReadonlyArray<{ readonly toolName: string; readonly toolCallId?: string }>;
  readonly toolResults?: ReadonlyArray<{ readonly toolCallId: string; readonly output?: unknown }>;
}): boolean {
  const rejected = new Set(
    step.toolResults
      ?.filter((r) => (r.output as { proposalRejected?: unknown } | null)?.proposalRejected)
      .map((r) => r.toolCallId)
  );
  return step.toolCalls.some(
    (call) => isProposalTool(call.toolName) && !rejected.has(call.toolCallId ?? "")
  );
}

/** The calls whose result is a confirm bar, a patch or a floor plan proposal. */
function isProposalTool(toolName: string): boolean {
  return (
    GEN_WRITE_TOOLS.has(toolName) ||
    toolName in PATCH_TOOL_EVENTS ||
    toolName === PROPOSE_FLOOR_PLAN_TOOL
  );
}

/** Catalog component names, for scrubbing one-hump calls like `Calendar(`. Test mocks may omit them. */
function catalogComponentNames(): string[] {
  const data = (catalog as { data?: { components?: Record<string, unknown> } }).data;
  return Object.keys(data?.components ?? {});
}

function isJsonRender(config: Pick<GenRunnerConfig, "provider" | "toolChoice">): boolean {
  return config.toolChoice?.toolName === "render_component" && config.provider === "google";
}

function genRunnerSystemPromptInput(
  config: Pick<GenRunnerConfig, "systemPrompt" | "provider" | "toolChoice">
): GenSystemPromptInput {
  if (!isJsonRender(config)) return config.systemPrompt;
  if (typeof config.systemPrompt === "string") {
    return `${config.systemPrompt}\n\n${JSON_RENDER_INSTRUCTIONS}`;
  }
  return {
    ...config.systemPrompt,
    staticPrefix: `${config.systemPrompt.staticPrefix}\n\n${JSON_RENDER_INSTRUCTIONS}`,
  };
}

/**
 * The system prompt the runner sends for `config`, flattened to a single string.
 * The spec cache keys on it, so a spec generated under one render mode is never
 * served for another.
 */
export function genRunnerSystemPrompt(
  config: Pick<GenRunnerConfig, "systemPrompt" | "provider" | "toolChoice">
): string {
  return flattenSystemPrompt(genRunnerSystemPromptInput(config));
}

function isCompleteRender(json: string, emitted: number): boolean {
  try {
    const parsed = JSON.parse(json) as { elements?: unknown } | null;
    return Array.isArray(parsed?.elements) && parsed.elements.length === emitted;
  } catch {
    // Not valid JSON: the document was cut off or malformed.
    return false;
  }
}

/** Appended to the system prompt when a forced render runs as JSON text. */
const JSON_RENDER_INSTRUCTIONS =
  "There is no render_component tool in this request. Respond with ONLY one " +
  'JSON object of the form {"elements":[...]} and no prose or code fences. ' +
  "The elements are exactly the list the render_component call would have " +
  "carried: every rule above about elements, keys, parentKey and props still " +
  "applies, and each element puts its props in a `props` object.";

function isKeyedElement(value: unknown): boolean {
  const element = value as { key?: unknown; type?: unknown } | null;
  return typeof element?.key === "string" && typeof element.type === "string";
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/** Emits what a tool call shows; true when it was a write whose proposal the tool rejected. */
async function handleToolCall(
  event: { toolCallId: string; toolName: string; input: unknown; invalid?: boolean },
  onEvent: GenEventCallback,
  alreadyEmitted = 0,
  tools: GenToolMap = {}
): Promise<boolean> {
  const { toolName, toolCallId, input } = event;

  // Permission check: blocked tool names (policy from agent-core)
  if (GEN_BLOCKED_TOOLS.has(toolName)) {
    await onEvent({
      type: "permission_denied",
      toolName,
      reason: `Tool "${toolName}" is not allowed in gen sessions`,
    });
    return false;
  }

  // Permission check: bash command patterns (policy from agent-core)
  if (toolName === "Bash") {
    const command = (input as Record<string, unknown>).command as string | undefined;
    if (command) {
      const blockReason = genIsBashCommandBlocked(command);
      if (blockReason) {
        await onEvent({ type: "permission_denied", toolName, reason: blockReason });
        return false;
      }
    }
  }

  // render_component emits element events (no status — handled by tool-result)
  if (toolName === "render_component") {
    const typedInput = input as { elements?: unknown[] };
    for (const element of (typedInput.elements ?? []).slice(alreadyEmitted)) {
      await onEvent({ type: "element", element });
    }
    return false;
  }

  // Write tools emit action_request (require user confirmation). A schema-invalid
  // call never executes, and the SDK resends its error to the model: no confirm bar.
  // A rejected proposal gets none either: the tool's result tells the model why.
  if (GEN_WRITE_TOOLS.has(toolName)) {
    if (event.invalid) return false;
    const context = await proposalContextOf(tools, toolName, input);
    if (context?.rejected) return true;
    const fields = describeFields(
      toolName,
      (tools[toolName] as { inputSchema?: unknown } | undefined)?.inputSchema,
      input,
      undefined,
      {},
      context
    );
    await onEvent({
      type: "action_request",
      actionId: toolCallId,
      toolName,
      toolInput: input,
      ...(fields ? { fields } : {}),
    });
    return false;
  }

  if (toolName === "load_tools") return false;

  // Read/status tools emit running status
  await onEvent({ type: "tool_status", tool: toolName, status: "running" });
  return false;
}
