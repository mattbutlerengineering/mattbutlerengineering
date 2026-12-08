import { createClosure, createClosures, mayClose, reopenClosure } from "./closure-command.js";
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

/** A transaction's answer once its after-commit work is done; a refusal is passed through. */
type Settled<Outcome> = Outcome extends { kind: "saved" | "reopened" }
  ? Omit<Outcome, "postCommit" | "notice">
  : Outcome;

type Logged<Input> = Input & { log: ClosureEffectLog };

type Create = Parameters<typeof createClosure>[0];
type CreateMany = Parameters<typeof createClosures>[0];
type Reopen = Parameters<typeof reopenClosure>[0];
type SetTonight = Parameters<typeof setTonight>[0];
type EndTonight = Parameters<typeof endTonight>[0];

interface ClosureCommits {
  create: (input: Create) => ReturnType<typeof createClosure>;
  createMany: (input: CreateMany) => ReturnType<typeof createClosures>;
  reopen: (input: Reopen) => ReturnType<typeof reopenClosure>;
}

interface TonightCommits {
  set: (input: SetTonight) => ReturnType<typeof setTonight>;
  end: (input: EndTonight) => ReturnType<typeof endTonight>;
}

export function createClosureCommandService(
  ports: ClosureEffectPorts,
  commits: ClosureCommits = {
    create: createClosure,
    createMany: createClosures,
    reopen: reopenClosure,
  }
) {
  return {
    async create({
      log,
      ...input
    }: Logged<Create>): Promise<Settled<Awaited<ReturnType<typeof createClosure>>>> {
      const outcome = await commits.create(input);
      if (outcome.kind !== "saved") return outcome;
      const { postCommit, ...answer } = outcome;
      if (postCommit) await settleClosureSave(ports, log, postCommit);
      return answer;
    },
    async createMany({
      log,
      ...input
    }: Logged<CreateMany>): Promise<Settled<Awaited<ReturnType<typeof createClosures>>>> {
      const outcome = await commits.createMany(input);
      if (outcome.kind !== "saved") return outcome;
      const { postCommit, ...answer } = outcome;
      for (const plan of postCommit) await settleClosureSave(ports, log, plan);
      return answer;
    },
    async reopen({
      log,
      ...input
    }: Logged<Reopen>): Promise<Settled<Awaited<ReturnType<typeof reopenClosure>>>> {
      const outcome = await commits.reopen(input);
      if (outcome.kind !== "reopened") return outcome;
      const { notice, ...answer } = outcome;
      if (notice) await settleReopen(ports, log, notice);
      return answer;
    },
    mayClose,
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
