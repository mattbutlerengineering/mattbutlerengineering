import type { WalkResult } from "@mbe/types";
import type { PassageStep } from "./passage-layout";

/**
 * Where the Passage's token stands for the gate the panel has open (`selected` is 0-based). Only
 * what the panel already states: the open gate, and whether the request was refused and where.
 */
export function passageStepFor(result: WalkResult, selected: number): PassageStep {
  const gate = Math.min(Math.max(selected, 0), Math.max(result.steps.length - 1, 0)) + 1;
  if (result.outcome !== "unavailable") return { gate, outcome: "booked" };
  return {
    gate,
    outcome: "refused",
    ...(result.stoppedAt !== undefined && { refusedAt: result.stoppedAt }),
  };
}
