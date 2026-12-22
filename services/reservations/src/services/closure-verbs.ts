import {
  createClosureV2,
  createClosuresV2,
  mayCloseV2,
  reopenClosureV2,
} from "./closure-command-v2.js";
import {
  settleClosureSave,
  settleReopen,
  type ClosureEffectLog,
  type ClosureEffectPorts,
} from "./closure-effects.js";
import { isTablePause } from "./closure-table-pause.js";
import { endTonight, setTonight } from "./tonight-command.js";

/**
 * The closure and Tonight verbs a caller gets: each runs its transaction and then settles what it
 * owes through the injected ports, and answers without the owed work, so no caller can forget it
 * (#11329). Built once, in `buildApp`.
 */

type Settled<Outcome> = Outcome extends { kind: "saved" | "reopened" }
  ? Omit<Outcome, "postCommit" | "notice">
  : Outcome;

type Logged<Input> = Input & { log: ClosureEffectLog };

type CreateV2 = Parameters<typeof createClosureV2>[0];
type CreateManyV2 = Parameters<typeof createClosuresV2>[0];
type ReopenV2 = Parameters<typeof reopenClosureV2>[0];
type SetTonight = Parameters<typeof setTonight>[0];
type EndTonight = Parameters<typeof endTonight>[0];

interface ClosureCommits {
  createV2: (input: CreateV2) => ReturnType<typeof createClosureV2>;
  createManyV2: (input: CreateManyV2) => ReturnType<typeof createClosuresV2>;
  reopenV2: (input: ReopenV2) => ReturnType<typeof reopenClosureV2>;
}

interface TonightCommits {
  set: (input: SetTonight) => ReturnType<typeof setTonight>;
  end: (input: EndTonight) => ReturnType<typeof endTonight>;
}

export function createClosureCommandService(
  ports: ClosureEffectPorts,
  commits: ClosureCommits = {
    createV2: createClosureV2,
    createManyV2: createClosuresV2,
    reopenV2: reopenClosureV2,
  }
) {
  return {
    async createV2({
      log,
      ...input
    }: Logged<CreateV2>): Promise<Settled<Awaited<ReturnType<typeof createClosureV2>>>> {
      const outcome = await commits.createV2(input);
      if (outcome.kind !== "saved") return outcome;
      const { postCommit, ...answer } = outcome;
      if (postCommit) await settleClosureSave(ports, log, postCommit);
      return answer;
    },
    async createManyV2({
      log,
      ...input
    }: Logged<CreateManyV2>): Promise<Settled<Awaited<ReturnType<typeof createClosuresV2>>>> {
      const outcome = await commits.createManyV2(input);
      if (outcome.kind !== "saved") return outcome;
      const { postCommit, ...answer } = outcome;
      for (const plan of postCommit) await settleClosureSave(ports, log, plan);
      return answer;
    },
    async reopenV2({
      log,
      ...input
    }: Logged<ReopenV2>): Promise<Settled<Awaited<ReturnType<typeof reopenClosureV2>>>> {
      const outcome = await commits.reopenV2(input);
      if (outcome.kind !== "reopened") return outcome;
      const { notice, ...answer } = outcome;
      if (notice) await settleReopen(ports, log, notice);
      return answer;
    },
    mayCloseV2,
    isTablePause,
  };
}

export function createTonightCommandService(
  ports: ClosureEffectPorts,
  commits: TonightCommits = { set: setTonight, end: endTonight }
) {
  return {
    async set({
      log,
      ...input
    }: Logged<SetTonight>): Promise<Settled<Awaited<ReturnType<typeof setTonight>>>> {
      const outcome = await commits.set(input);
      if (outcome.kind !== "saved") return outcome;
      const { postCommit, ...answer } = outcome;
      if (postCommit) await settleClosureSave(ports, log, postCommit);
      return answer;
    },
    /** Ending removes a rule and cancels nothing, so it owes nothing after commit. */
    end: (input: EndTonight) => commits.end(input),
  };
}

export type ClosureCommandService = ReturnType<typeof createClosureCommandService>;
export type TonightCommandService = ReturnType<typeof createTonightCommandService>;
