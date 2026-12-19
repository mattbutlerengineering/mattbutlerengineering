import { describe, it, expect, vi } from "vitest";
import {
  createConfirmedRuns,
  type ConfirmedRunStore,
  type StoredRun,
} from "./gen-confirmed-runs.js";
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

  it("does not append the wont-resend suffix twice when a failure already ends with it", async () => {
    const store = memoryStore();
    const alreadyTagged = {
      error: "Failed. This card won't send it again. To retry, ask for the change again.",
      unsure: true,
    };
    await createConfirmedRuns(undefined, store)("k")(INPUT, async () => alreadyTagged);

    const replay = (await createConfirmedRuns(undefined, store)("k")(INPUT, async () => SAVED)) as {
      error: string;
      wontResend?: boolean;
    };

    expect(replay.wontResend).toBe(true);
    expect(replay.error).toBe(alreadyTagged.error);
  });

  it("distinguishes in-flight vs settled edits and catches thrown in-process replays", async () => {
    const once = createConfirmedRuns()("k");
    let rejectFirst!: (err: Error) => void;
    const first = once(
      INPUT,
      () =>
        new Promise((_res, rej) => {
          rejectFirst = rej;
        })
    );

    const editedInFlight = (await once({ ...INPUT, status: "AVAILABLE" }, async () => SAVED)) as {
      error: string;
      wontResend?: boolean;
    };
    expect(editedInFlight.wontResend).toBeUndefined();
    expect(editedInFlight.error).toMatch(/^Couldn't confirm/);

    rejectFirst(new Error("boom"));
    await expect(first).rejects.toThrow("boom");

    const editedAfterSettle = (await once(
      { ...INPUT, status: "AVAILABLE" },
      async () => SAVED
    )) as { error: string; wontResend?: boolean };
    expect(editedAfterSettle.wontResend).toBe(true);
    expect(editedAfterSettle.error).toMatch(WONT_RESEND);

    const sameAfterThrow = (await once(INPUT, async () => SAVED)) as {
      error: string;
      wontResend?: boolean;
    };
    expect(sameAfterThrow.wontResend).toBe(true);
    expect(sameAfterThrow.error).toMatch(/^Couldn't confirm/);
  });

  it("forgets plain failures and NOT_EXECUTED, but keeps unsure and non-object results", async () => {
    const runs = createConfirmedRuns();

    const plainFail = runs("k-plain");
    const exec1 = vi
      .fn()
      .mockResolvedValueOnce({ error: "Validation failed." })
      .mockResolvedValueOnce(SAVED);
    await plainFail(INPUT, exec1);
    expect(await plainFail(INPUT, exec1)).toEqual(SAVED);
    expect(exec1).toHaveBeenCalledTimes(2);

    const unsureRun = runs("k-unsure");
    const exec2 = vi.fn().mockResolvedValue({ error: "Timed out.", unsure: true });
    await unsureRun(INPUT, exec2);
    const secondUnsure = (await unsureRun(INPUT, exec2)) as {
      error: string;
      wontResend?: boolean;
    };
    expect(secondUnsure.wontResend).toBe(true);
    expect(secondUnsure.error).toMatch(WONT_RESEND);
    expect(exec2).toHaveBeenCalledTimes(1);

    const nullRun = runs("k-null");
    const exec3 = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(SAVED);
    expect(await nullRun(INPUT, exec3)).toBeNull();
    expect(await nullRun(INPUT, exec3)).toBeNull();
    expect(exec3).toHaveBeenCalledTimes(1);
  });

  it("prunes in-memory runs strictly past retentionMs and defaults retention to 24 hours", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-18T00:00:00.000Z"));
      const defaultRuns = createConfirmedRuns();
      const execDefault = vi.fn().mockResolvedValue(SAVED);
      await defaultRuns("k")(INPUT, execDefault);

      // Exactly 24h later is still retained (`now - run.at > retentionMs`).
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);
      await defaultRuns("k")(INPUT, execDefault);
      expect(execDefault).toHaveBeenCalledTimes(1);

      // 1ms past 24h is pruned and runs again.
      vi.advanceTimersByTime(1);
      await defaultRuns("k")(INPUT, execDefault);
      expect(execDefault).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not cache store replays in memory and tolerates store persistence failures", async () => {
    const store = memoryStore();
    await createConfirmedRuns(undefined, store)("k")(INPUT, async () => SAVED);

    const instanceB = createConfirmedRuns(undefined, store);
    expect(await instanceB("k")(INPUT, async () => ({ other: true }))).toEqual(SAVED);

    // Because instanceB saw a store replay, it removed its local entry; clearing the store
    // lets a new call execute rather than returning a stale local cache entry.
    store.rows.clear();
    const execFresh = vi.fn().mockResolvedValue({ fresh: true });
    expect(await instanceB("k")(INPUT, execFresh)).toEqual({ fresh: true });
    expect(execFresh).toHaveBeenCalledTimes(1);

    const flakyStore: ConfirmedRunStore = {
      claim: async () => ({ claimed: true }),
      finish: async () => {
        throw new Error("db down");
      },
      release: async () => {
        throw new Error("db down");
      },
    };
    expect(
      await createConfirmedRuns(undefined, flakyStore)("k2")(INPUT, async () => SAVED)
    ).toEqual(SAVED);
    await expect(
      createConfirmedRuns(undefined, flakyStore)("k3")(INPUT, async () => {
        throw new Error("write failed");
      })
    ).rejects.toThrow("write failed");
  });
});
