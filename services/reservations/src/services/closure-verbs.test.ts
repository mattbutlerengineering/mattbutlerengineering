import { describe, expect, it, vi } from "vitest";
import type { ClosurePostCommit } from "./closure-command.js";
import type { ClosureEffectPorts } from "./closure-effects.js";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

const { createClosureCommandService, createTonightCommandService } =
  await import("./closure-verbs.js");

/** In-memory ports: each effect is recorded in the order it ran; `fail` names the ones that throw. */
function ports(fail: readonly string[] = []) {
  const ran: unknown[][] = [];
  const errors: string[] = [];
  const effect = (name: string, args: unknown[]) => {
    if (fail.includes(name)) throw new Error(`${name} down`);
    ran.push([name, ...args]);
  };
  const effects: ClosureEffectPorts = {
    loadChanges: async (venueId, ruleId, carried) => {
      effect("load", [venueId, ruleId, carried]);
      return { cancelled: [], moved: [] };
    },
    transitions: {
      settleClosure: async (venueId) => effect("publish", [venueId]),
    },
    refunds: {
      enqueue: async (venueId, ruleId, carried) => {
        effect("refunds", [venueId, ruleId, carried]);
        return 0;
      },
    },
    notices: {
      enqueueForClosure: async ({ now: _now, ...input }) => {
        effect("closureNotices", [input]);
        return 0;
      },
      enqueueForReopen: async ({ now: _now, ...input }) => {
        effect("reopenNotices", [input]);
        return 0;
      },
    },
  };
  const log = { error: vi.fn((_context: unknown, message: string) => void errors.push(message)) };
  return { effects, ran, errors, log: log as never, names: () => ran.map(([name]) => name) };
}

const plan = (patch: Partial<ClosurePostCommit> = {}): ClosurePostCommit => ({
  venueId: "v",
  ruleId: "dr-1",
  carried: [],
  refunds: true,
  givenBack: null,
  ...patch,
});
const GIVEN_BACK = { ruleId: "dr-old", outcomeIds: ["o1"], from: "2026-12-25" };
const RESULT = { ruleId: "dr-1", version: 5, changeId: "chg-1" };
const INPUT = { venueId: "v" } as never;

/** The transactions, faked: each answers what the test says it decided. */
const commits = (outcome: unknown) => {
  const run = vi.fn(async () => outcome as never);
  return { run, closure: { createV2: run, createManyV2: run, reopenV2: run } };
};

const FULL_ORDER = [
  ["load", "v", "dr-1", ["o-old"]],
  ["publish", "v"],
  ["refunds", "v", "dr-1", ["o-old"]],
  ["closureNotices", { venueId: "v", ruleId: "dr-1", carried: ["o-old"] }],
  ["reopenNotices", { venueId: "v", ruleId: "dr-old", only: ["o1"], date: "2026-12-25" }],
];

describe("a transaction that throws", () => {
  type Verb = (p: ReturnType<typeof ports>, commit: () => Promise<never>) => Promise<unknown>;
  const closures = (p: ReturnType<typeof ports>, commit: () => Promise<never>) =>
    createClosureCommandService(p.effects, {
      createV2: commit,
      createManyV2: commit,
      reopenV2: commit,
    });
  const input = (p: ReturnType<typeof ports>) => ({ venueId: "v", log: p.log }) as never;

  it.each<[string, Verb]>([
    ["createV2", (p, commit) => closures(p, commit).createV2(input(p))],
    ["createManyV2", (p, commit) => closures(p, commit).createManyV2(input(p))],
    ["reopenV2", (p, commit) => closures(p, commit).reopenV2(input(p))],
    [
      "Tonight set",
      (p, commit) =>
        createTonightCommandService(p.effects, { set: commit, end: commit }).set(input(p)),
    ],
  ])("%s rejects with its error and runs no effect", async (_verb, run) => {
    const p = ports();
    const commit = vi.fn(async (): Promise<never> => {
      expect(p.ran).toEqual([]);
      throw new Error("rolled back");
    });

    await expect(run(p, commit)).rejects.toThrow("rolled back");

    expect(commit).toHaveBeenCalledOnce();
    expect(p.ran).toEqual([]);
    expect(p.errors).toEqual([]);
  });
});

describe("create", () => {
  const saved = (postCommit: ClosurePostCommit | null) => ({
    kind: "saved",
    result: RESULT,
    postCommit,
  });
  const create = (p: ReturnType<typeof ports>, outcome: unknown) => {
    const fake = commits(outcome);
    const service = createClosureCommandService(p.effects, fake.closure);
    return { fake, done: service.createV2({ venueId: "v", log: p.log } as never) };
  };

  it("publishes, refunds and notifies after the commit, and answers without the owed work", async () => {
    const p = ports();
    const { fake, done } = create(p, saved(plan({ carried: ["o-old"], givenBack: GIVEN_BACK })));

    expect(await done).toEqual({ kind: "saved", result: RESULT });
    expect(p.ran).toEqual(FULL_ORDER);
    // The logger is the effects' own; the transaction never sees it.
    expect(fake.run).toHaveBeenCalledWith(INPUT);
  });

  it("enqueues no refund job for a save that cancelled nobody", async () => {
    const p = ports();
    await create(p, saved(plan({ refunds: false }))).done;
    expect(p.names()).toEqual(["load", "publish", "closureNotices"]);
  });

  it("runs nothing for a save that owes nothing, or a refusal", async () => {
    const p = ports();
    expect(await create(p, saved(null)).done).toEqual({ kind: "saved", result: RESULT });
    expect(await create(p, { kind: "forbidden" }).done).toEqual({ kind: "forbidden" });
    expect(p.ran).toEqual([]);
  });

  it.each([
    [
      "load",
      "closure SSE events were not published",
      ["refunds", "closureNotices", "reopenNotices"],
    ],
    [
      "publish",
      "closure SSE events were not published",
      ["load", "refunds", "closureNotices", "reopenNotices"],
    ],
    [
      "refunds",
      "Failed to enqueue closure refund jobs",
      ["load", "publish", "closureNotices", "reopenNotices"],
    ],
    [
      "closureNotices",
      "closure notices were not enqueued",
      ["load", "publish", "refunds", "reopenNotices"],
    ],
    [
      "reopenNotices",
      "given-back reopen notices were not enqueued",
      ["load", "publish", "refunds", "closureNotices"],
    ],
  ])("logs a failed %s step and still runs the rest", async (step, message, rest) => {
    const p = ports([step]);

    const outcome = await create(p, saved(plan({ givenBack: GIVEN_BACK }))).done;

    expect(outcome).toEqual({ kind: "saved", result: RESULT });
    expect(p.errors).toEqual([message]);
    expect(p.names()).toEqual(rest);
  });
});

describe("createMany", () => {
  const run = (p: ReturnType<typeof ports>, outcome: unknown) =>
    createClosureCommandService(p.effects, commits(outcome).closure).createManyV2({
      venueId: "v",
      log: p.log,
    } as never);

  it("settles each item's owed work in order, after the batch committed", async () => {
    const p = ports(["refunds"]);

    const outcome = await run(p, {
      kind: "saved",
      result: { version: 6, results: [] },
      postCommit: [plan(), plan({ ruleId: "dr-2", refunds: false })],
    });

    expect(outcome).toEqual({ kind: "saved", result: { version: 6, results: [] } });
    expect(p.ran.filter(([name]) => name === "closureNotices")).toEqual([
      ["closureNotices", { venueId: "v", ruleId: "dr-1", carried: [] }],
      ["closureNotices", { venueId: "v", ruleId: "dr-2", carried: [] }],
    ]);
    expect(p.names()).toEqual([
      "load",
      "publish",
      "closureNotices",
      "load",
      "publish",
      "closureNotices",
    ]);
  });

  it("runs nothing for a refused batch", async () => {
    const p = ports();
    const refusal = { kind: "decision_required", groupKeys: ["g"] };
    expect(await run(p, refusal)).toEqual(refusal);
    expect(p.ran).toEqual([]);
  });
});

describe("reopen", () => {
  const run = (p: ReturnType<typeof ports>, outcome: unknown) =>
    createClosureCommandService(p.effects, commits(outcome).closure).reopenV2({
      venueId: "v",
      log: p.log,
    } as never);
  const reopened = (notice: unknown) => ({ kind: "reopened", result: RESULT, notice });

  it("enqueues the reopen notice the commit decided, one date only when it was one", async () => {
    const p = ports();
    const notice = { venueId: "v", ruleId: "dr-1", date: "2026-12-24" };

    expect(await run(p, reopened(notice))).toEqual({ kind: "reopened", result: RESULT });
    expect(p.ran).toEqual([["reopenNotices", notice]]);
  });

  it("runs nothing when no guest is to be told, or the reopen is refused", async () => {
    const p = ports();
    await run(p, reopened(null));
    expect(await run(p, { kind: "not_found" })).toEqual({ kind: "not_found" });
    expect(p.ran).toEqual([]);
  });

  it("logs, never throws, when the queue is down after the commit", async () => {
    const p = ports(["reopenNotices"]);

    expect(await run(p, reopened({ venueId: "v", ruleId: "dr-1" }))).toEqual({
      kind: "reopened",
      result: RESULT,
    });
    expect(p.errors).toEqual(["closure notices were not enqueued"]);
  });
});

describe("tonight", () => {
  const service = (p: ReturnType<typeof ports>, outcome: unknown) => {
    const end = vi.fn(async () => ({ kind: "not_found" }) as const);
    const set = vi.fn(async () => outcome as never);
    return { end, set, tonight: createTonightCommandService(p.effects, { set, end }) };
  };
  const saved = (postCommit: ClosurePostCommit | null) => ({
    kind: "saved",
    result: RESULT,
    postCommit,
  });

  it("settles a close-early's owed work and answers without it", async () => {
    const p = ports();
    const { tonight, set } = service(p, saved(plan({ carried: ["o-old"], givenBack: GIVEN_BACK })));

    expect(await tonight.set({ venueId: "v", log: p.log } as never)).toEqual({
      kind: "saved",
      result: RESULT,
    });
    expect(p.ran).toEqual(FULL_ORDER);
    expect(set).toHaveBeenCalledWith(INPUT);
  });

  it("runs nothing for a change that owes nothing, a refusal, or ending one", async () => {
    const p = ports();
    await service(p, saved(null)).tonight.set({ venueId: "v", log: p.log } as never);
    const refused = service(p, { kind: "closure_exists" });
    expect(await refused.tonight.set({ venueId: "v", log: p.log } as never)).toEqual({
      kind: "closure_exists",
    });
    expect(await refused.tonight.end(INPUT)).toEqual({ kind: "not_found" });
    expect(refused.end).toHaveBeenCalledWith(INPUT);
    expect(p.ran).toEqual([]);
  });
});
