import { describe, it, expect, vi } from "vitest";
import { createConfirmedRuns } from "./gen-confirmed-runs.js";
import type { ConfirmedRunStore, StoredRun } from "../services/gen-confirmed-run-types.js";
import { NOT_EXECUTED } from "./gen-tool-support.js";

/**
 * #11508: the record of confirmed writes outlives the process. A second `createConfirmedRuns`
 * over the same store stands in for the service after a restart (its own memory is empty).
 */

const INPUT = { table: "3", status: "DIRTY" };
const SAVED = { table: { id: "t1", status: "DIRTY" } };
const WONT_RESEND = /This card won't send it again\. To retry, ask for the change again\.$/;

/** A store whose rows survive across `createConfirmedRuns` instances. */
function memoryStore(): ConfirmedRunStore & { readonly rows: Map<string, StoredRun> } {
  const rows = new Map<string, StoredRun>();
  return {
    rows,
    claim: async (key, input) => {
      const existing = rows.get(key);
      if (existing) return { claimed: false, run: existing };
      rows.set(key, { input, settled: false, outcome: null });
      return { claimed: true };
    },
    finish: async (key, outcome) => {
      const row = rows.get(key);
      if (row) rows.set(key, { ...row, settled: true, outcome });
    },
    release: async (key) => {
      rows.delete(key);
    },
  };
}

describe("confirmed runs across a restart (#11508)", () => {
  it("sends no second write for a confirmed action after a restart", async () => {
    const store = memoryStore();
    const execute = vi.fn().mockResolvedValue(SAVED);
    await createConfirmedRuns(undefined, store)("k")(INPUT, execute);

    const afterRestart = await createConfirmedRuns(undefined, store)("k")(INPUT, execute);

    expect(afterRestart).toEqual(SAVED);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("says a failed-to-confirm write can't be sent again after a restart", async () => {
    const store = memoryStore();
    const execute = vi.fn().mockRejectedValue(new Error("socket hang up"));
    await expect(createConfirmedRuns(undefined, store)("k")(INPUT, execute)).rejects.toThrow();

    const second = (await createConfirmedRuns(undefined, store)("k")(INPUT, execute)) as {
      error: string;
    };

    expect(second.error).toMatch(/^Couldn't confirm/);
    expect(second.error).toMatch(WONT_RESEND);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("sends no second write when the first was still running at the restart", async () => {
    const store = memoryStore();
    // The first process died mid-write: claimed, never finished.
    const never = new Promise<unknown>(() => undefined);
    void createConfirmedRuns(undefined, store)("k")(INPUT, () => never);
    await vi.waitFor(() => expect(store.rows.size).toBe(1));
    const execute = vi.fn().mockResolvedValue(SAVED);

    const second = (await createConfirmedRuns(undefined, store)("k")(INPUT, execute)) as {
      error: string;
    };

    expect(second.error).toMatch(/^Couldn't confirm/);
    expect(second.error).toMatch(WONT_RESEND);
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends nothing for an edited card after a restart", async () => {
    const store = memoryStore();
    await createConfirmedRuns(undefined, store)("k")(INPUT, async () => SAVED);
    const execute = vi.fn().mockResolvedValue(SAVED);

    const second = (await createConfirmedRuns(undefined, store)("k")(
      { ...INPUT, status: "AVAILABLE" },
      execute
    )) as { error: string };

    expect(second.error).toMatch(/^Couldn't confirm/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("lets an attempt that wrote nothing run again after a restart", async () => {
    const store = memoryStore();
    const nothing = { error: "Refused.", [NOT_EXECUTED]: true };
    await createConfirmedRuns(undefined, store)("k")(INPUT, async () => nothing);
    const execute = vi.fn().mockResolvedValue(SAVED);

    const second = await createConfirmedRuns(undefined, store)("k")(INPUT, execute);

    expect(second).toEqual(SAVED);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("joins a write running in this process instead of treating it as a restart", async () => {
    const store = memoryStore();
    const once = createConfirmedRuns(undefined, store)("k");
    let finish!: (value: unknown) => void;
    const execute = vi.fn().mockReturnValue(new Promise((resolve) => (finish = resolve)));

    const first = once(INPUT, execute);
    const second = once(INPUT, execute);
    finish(SAVED);

    expect(await first).toEqual(SAVED);
    expect(await second).toEqual(SAVED);
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
