/**
 * What the chat offers the model on each step. The runner and the chat eval both call this
 * (#14095, #14023), so the eval cannot drift from production.
 */
import { needsServiceQuestion } from "./gen-agent-conversation-tools.js";

export interface FinishedStep {
  readonly toolCalls: ReadonlyArray<{ readonly toolName: string; readonly toolCallId?: string }>;
  readonly toolResults?: ReadonlyArray<{ readonly toolCallId: string; readonly output?: unknown }>;
}

export interface StepSettingsInput {
  readonly stepNumber: number;
  readonly steps: ReadonlyArray<FinishedStep>;
  readonly maxSteps: number;
  /** The tools this step is scoped to; every tool in toolNames when unset. */
  readonly active: readonly string[] | undefined;
  readonly toolNames: readonly string[];
  /** The newest user message. */
  readonly request: string;
  /** The calls whose result is a confirm bar, a patch or a floor plan proposal. */
  readonly isProposalTool: (toolName: string) => boolean;
}

export interface StepSettings {
  activeTools?: string[];
  toolChoice?: "none" | { type: "tool"; toolName: string };
}

const ASK_TOOL = "ask_choice";

export function chatStepSettings(input: StepSettingsInput): StepSettings | undefined {
  const { stepNumber, steps = [], maxSteps, active, toolNames, request, isProposalTool } = input;
  if (active && active.length === 0) return { toolChoice: "none" };
  const offered = active ?? toolNames;
  if (stepNumber === 0 && offered.includes(ASK_TOOL) && needsServiceQuestion(request)) {
    return { activeTools: [ASK_TOOL], toolChoice: { type: "tool", toolName: ASK_TOOL } };
  }
  // #13618: once ask_choice asked, answer in text without proposing writes on guessed values.
  if (steps.some(stepAskedQuestion)) return { toolChoice: "none" };
  if (stepNumber !== maxSteps - 1 || steps.some((s) => stepShowedOutput(s, isProposalTool))) {
    return active ? { activeTools: [...active] } : undefined;
  }
  // #11132/#11183: the last step answers in text. Only proposals stay on offer: the model may
  // still propose a write, but cannot spend the step on reads or panels.
  const proposalTools = offered.filter(isProposalTool);
  return proposalTools.length > 0 ? { activeTools: proposalTools } : { toolChoice: "none" };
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
    (call) => call.toolName === ASK_TOOL && questionIds.has(call.toolCallId ?? "")
  );
}

/**
 * True when a finished step proposed a write or patch: its confirm bar is the turn's
 * answer, so the last step must stay free to finish it. Panels (render calls) and an
 * opening sentence are not an answer (#11183), so they do not count.
 */
function stepShowedOutput(
  step: FinishedStep,
  isProposalTool: (toolName: string) => boolean
): boolean {
  const rejected = new Set(
    step.toolResults
      ?.filter((r) => (r.output as { proposalRejected?: unknown } | null)?.proposalRejected)
      .map((r) => r.toolCallId)
  );
  return step.toolCalls.some(
    (call) => isProposalTool(call.toolName) && !rejected.has(call.toolCallId ?? "")
  );
}
