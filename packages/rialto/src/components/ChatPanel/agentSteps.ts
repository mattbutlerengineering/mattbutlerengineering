import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import type { NDJSONLine } from "./chatStreamWire.js";

/** One tool call of the reply in flight, as `tool_status` lines report it. */
export interface ActivityStep {
  id: string;
  tool: string;
  status: "running" | "done" | "failed";
}

/** A multi-step plan the agent proposed, and where staff left it. */
export interface PlanState {
  planId: string;
  steps: ReadonlyArray<{ id: string; label: string }>;
  /** `proposed` waits for Proceed or Cancel; `running` follows the reply; `done` has finished. */
  status: "proposed" | "running" | "done";
}

/** Folds one `tool_status` line into the steps so far. Returns a new list. */
export function applyToolStatus(
  steps: readonly ActivityStep[],
  line: Pick<NDJSONLine, "tool" | "status" | "failed">
): ActivityStep[] {
  const tool = line.tool ?? "";
  if (line.status === "running") {
    return [...steps, { id: `${tool}-${steps.length}`, tool, status: "running" }];
  }
  const status = line.failed ? "failed" : "done";
  const at = steps.map((s) => s.tool === tool && s.status === "running").lastIndexOf(true);
  // A report with no start line is still a step that happened.
  if (at === -1) return [...steps, { id: `${tool}-${steps.length}`, tool, status }];
  return steps.map((s, i) => (i === at ? { ...s, status } : s));
}

/** Ends every step still running: its tool never reported back. */
export function settleSteps(
  steps: readonly ActivityStep[],
  status: "done" | "failed"
): ActivityStep[] {
  return steps.some((s) => s.status === "running")
    ? steps.map((s) => (s.status === "running" ? { ...s, status } : s))
    : [...steps];
}

/** Wire data is untyped: a plan needs an id and at least one step with a string id and label. */
export function toPlan(line: NDJSONLine): PlanState | null {
  const { planId, steps } = line;
  if (typeof planId !== "string" || !planId || !Array.isArray(steps) || steps.length === 0) {
    return null;
  }
  const valid = steps.every(
    (s) => typeof s?.id === "string" && typeof s?.label === "string" && s.label !== ""
  );
  return valid
    ? { planId, steps: steps.map(({ id, label }) => ({ id, label })), status: "proposed" }
    : null;
}

const keepRunningPlan = (plan: PlanState | null): PlanState | null =>
  plan?.status === "running" ? plan : null;

const finishPlan = (plan: PlanState | null): PlanState | null =>
  plan?.status === "running" ? { ...plan, status: "done" } : plan;

/** The tool steps and the plan of the reply in flight, and how each stream event moves them. */
export function useAgentProgress() {
  const [activity, setActivity] = useState<ActivityStep[]>([]);
  const [plan, setPlan] = useState<PlanState | null>(null);
  const controls = useMemo(
    () => ({
      /** A new chat: nothing carries over. */
      clearAgent: () => {
        setActivity([]);
        setPlan(null);
      },
      /** A new reply starts: a plan staff proceeded with follows it, any other is dropped. */
      beginAgent: () => {
        setActivity([]);
        setPlan(keepRunningPlan);
      },
      /** A `tool_status` or `plan` line arrived. */
      observeAgent: (line: NDJSONLine) => {
        if (line.type === "plan") {
          const proposed = toPlan(line);
          if (proposed) setPlan(proposed);
        } else {
          setActivity((steps) => applyToolStatus(steps, line));
        }
      },
      /** The reply ended, cleanly or not. Steps still running end with it. */
      endAgent: (clean: boolean) => {
        setActivity((steps) => settleSteps(steps, clean ? "done" : "failed"));
        setPlan(clean ? finishPlan : null);
      },
    }),
    []
  );
  return { activity, plan, setPlan, ...controls };
}

/** Proceed or Cancel on the proposed plan, sent as the next user turn. */
export function usePlanAnswer(
  plan: PlanState | null,
  setPlan: Dispatch<SetStateAction<PlanState | null>>,
  send: (content: string) => Promise<void>
) {
  const { messages: t } = useRialtoLocale();
  return useCallback(
    async (planId: string, answer: "proceed" | "cancel"): Promise<void> => {
      if (plan?.planId !== planId || plan.status !== "proposed") return;
      setPlan(answer === "proceed" ? { ...plan, status: "running" } : null);
      await send(answer === "proceed" ? t.planProceedMessage : t.planCancelMessage);
    },
    [plan, setPlan, send, t]
  );
}
