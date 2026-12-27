/**
 * One case's model turn for the chat eval: the chat's real system prompt and tool definitions,
 * with each tool's `execute` replaced by a canned reply. Apart from run.ts so a mock model can
 * drive it in tests (run.ts runs on import).
 */
import { generateText, stepCountIs, type LanguageModel, type ToolSet } from "ai";
import { catalog } from "@mbe/rialto-catalog/catalog";
import type { ChatEvalCase, ToolCall } from "./types.js";
import {
  buildAgentSystemPrompt,
  chatComponentReference,
  type ChatPage,
} from "../../src/routes/gen-agent-prompt.js";
import { CONFIRMATION_PENDING, createAgentTools } from "../../src/routes/gen-agent-tools.js";
import { GEN_WRITE_TOOLS, isProposalTool } from "../../src/routes/gen-runner.js";
import { chatStepSettings } from "../../src/routes/gen-step-settings.js";
import { CODE_MODE_TOOL_NAME, createCodeModeTool } from "../../src/routes/gen-agent-code-mode.js";
import {
  activeToolNames,
  createLoadToolsTool,
  LOAD_TOOLS,
} from "../../src/routes/gen-agent-tool-groups.js";

const MAX_STEPS = 4;
const CANNED_RESULT = JSON.stringify({ ok: true, note: "eval stub: no real data" });
const silentLog = { info() {}, warn() {}, error() {}, debug() {} } as never;

function stubbedResult(name: string, input: Record<string, unknown>): string {
  if (GEN_WRITE_TOOLS.has(name)) {
    return JSON.stringify(CONFIRMATION_PENDING);
  }
  if (name === "lookup_reservation") {
    const guestName = typeof input.guestName === "string" ? input.guestName : "Guest";
    const date = typeof input.date === "string" ? input.date : "today";
    return JSON.stringify({
      reservations: [
        {
          id: "res-eval-stub",
          guestName,
          partySize: 2,
          status: "CONFIRMED",
          localDateTime: `${date} 7:00 PM`,
        },
      ],
      note: "eval stub: no real data",
    });
  }
  if (name === "check_availability") {
    return JSON.stringify({
      slots: [
        { localTime: "18:00", available: true },
        { localTime: "19:30", available: true },
      ],
      note: "eval stub: no real data",
    });
  }
  return CANNED_RESULT;
}

function stubbedTools(c: ChatEvalCase, codeModeEnabled: boolean): ToolSet {
  const real = createAgentTools(silentLog, {} as Parameters<typeof createAgentTools>[1], {
    venueId: c.context.venueId,
    timeZone: c.context.timeZone,
    floorPlanId: c.context.focus?.kind === "floorPlan" ? c.context.focus.id : undefined,
    incognito: c.context.incognito,
    autonomy: c.context.autonomy,
  });
  const codeMode = codeModeEnabled
    ? createCodeModeTool({
        api: {} as Parameters<typeof createCodeModeTool>[0]["api"],
        venueId: c.context.venueId,
        timeZone: c.context.timeZone,
        log: silentLog,
      })
    : {};
  const stubbed = Object.fromEntries(
    Object.entries({ ...real, ...codeMode }).map(([name, def]) => [
      name,
      {
        ...def,
        // ask_choice keeps its real execute (pure): the stop rule reads the question it emits.
        execute:
          name === "ask_choice"
            ? def.execute
            : async (input: unknown) =>
                stubbedResult(name, (input ?? {}) as Record<string, unknown>),
      },
    ])
  ) as ToolSet;
  return { ...stubbed, [LOAD_TOOLS]: createLoadToolsTool() };
}

export interface CaseTurnOptions {
  readonly model: LanguageModel;
  readonly codeModeEnabled: boolean;
  /** Awaited before each model step (the live run paces free-tier calls with it). */
  readonly beforeStep?: () => Promise<void>;
}

export function runCaseTurn(c: ChatEvalCase, options: CaseTurnOptions) {
  const { model, codeModeEnabled, beforeStep } = options;
  const page = c.context.page as ChatPage | undefined;
  const system = buildAgentSystemPrompt({
    venueId: c.context.venueId,
    timeZone: c.context.timeZone,
    page,
    focus: c.context.focus,
    focusDate: c.context.focusDate,
    incognito: c.context.incognito,
    autonomy: c.context.autonomy,
    recentEntities: c.context.recentEntities,
    now: new Date(c.context.now),
    catalogPrompt: chatComponentReference(catalog.prompt()),
  });
  const tools = stubbedTools(c, codeModeEnabled);
  const maxSteps = c.maxSteps ?? MAX_STEPS;
  return generateText({
    model,
    system,
    ...(c.history && c.history.length > 0
      ? { messages: [...c.history, { role: "user" as const, content: c.request }] }
      : { prompt: c.request }),
    tools,
    stopWhen: stepCountIs(maxSteps),
    prepareStep: async ({ stepNumber, steps }) => {
      await beforeStep?.();
      const active = activeToolNames(
        {
          page,
          incognito: c.context.incognito,
          autonomy: c.context.autonomy,
          hasVenue: Boolean(c.context.venueId),
          codeModeEnabled: codeModeEnabled && Boolean(tools[CODE_MODE_TOOL_NAME]),
        },
        steps
      );
      return chatStepSettings({
        stepNumber,
        steps,
        maxSteps,
        active,
        toolNames: Object.keys(tools),
        request: c.request,
        isProposalTool,
      }) as never;
    },
  });
}

export function callsOf(result: Awaited<ReturnType<typeof runCaseTurn>>): ToolCall[] {
  return result.steps.flatMap((s, step) =>
    s.toolCalls.map((t) => ({
      name: t.toolName,
      args: (t.input ?? {}) as Record<string, unknown>,
      step,
    }))
  );
}
