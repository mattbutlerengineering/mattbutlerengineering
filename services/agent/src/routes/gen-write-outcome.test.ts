import { describe, it, expect, vi } from "vitest";
import { runWrite, outcomeOfResult, type WriteSteps } from "./gen-write-outcome.js";
import { NOT_EXECUTED } from "./gen-tool-support.js";

function problem(status: number, detail = "Refused.") {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail },
  });
}

const timedOut = () => new DOMException("The operation timed out.", "TimeoutError");

function run<T extends object>(
  write: (steps: WriteSteps) => Promise<T>,
  options: { unsureFromStart?: string } = {}
) {
  return runWrite({ action: "seat the party", onError: vi.fn(), ...options }, write);
}

describe("runWrite", () => {
  describe("saved", () => {
    it("marks a result returned after a write was sent", async () => {
      const result = await run(async (steps) => {
        steps.sending("lookup_reservation");
        return { seated: true };
      });

      expect(result).toEqual({ seated: true, outcome: "saved" });
    });
  });

  describe("not-executed", () => {
    it("marks a result returned before any write, and releases the action's single use", async () => {
      const early = { error: "This booking is already cancelled." } as const;

      const result = await run(async () => early);

      expect(result).toEqual({ ...early, outcome: "not-executed", [NOT_EXECUTED]: true });
      expect(early).not.toHaveProperty("outcome");
    });

    it("covers a read that timed out before any write", async () => {
      const result = await run(async () => {
        throw timedOut();
      });

      expect(result).toMatchObject({
        outcome: "not-executed",
        [NOT_EXECUTED]: true,
        error: expect.stringContaining("Nothing was changed."),
      });
    });
  });

  describe("refused", () => {
    it("carries the server's refusal of a sent write", async () => {
      const result = await run(async (steps) => {
        steps.sending("lookup_reservation");
        throw problem(409, "Table is taken.");
      });

      expect(result).toEqual({
        outcome: "refused",
        refused: true,
        error: "Table is taken. Nothing was changed.",
      });
    });

    it("marks a refused read as nothing written", async () => {
      const result = await run(async () => {
        throw problem(404);
      });

      expect(result).toMatchObject({ outcome: "refused", [NOT_EXECUTED]: true });
    });
  });

  describe("timed out", () => {
    it("is unsure once a write was sent", async () => {
      const result = await run(async (steps) => {
        steps.sending("lookup_reservation");
        throw timedOut();
      });

      expect(result).toEqual({
        outcome: "unsure",
        unsure: true,
        error:
          "Couldn't confirm the change was saved. Check lookup_reservation before trying again.",
      });
    });

    it("is unsure before a write too, when the tool says so from the start", async () => {
      const result = await run(
        async () => {
          throw timedOut();
        },
        { unsureFromStart: "lookup_reservation" }
      );

      expect(result).toMatchObject({ outcome: "unsure", unsure: true });
      expect(result).not.toHaveProperty(NOT_EXECUTED);
    });
  });

  describe("partial", () => {
    const halfDone = (failure: unknown) => async (steps: WriteSteps) => {
      steps.sending("lookup_reservation");
      steps.saved("Confirming the booking", { confirmed: true });
      throw failure;
    };

    it("reports the saved steps when a later write is refused", async () => {
      const result = await run(halfDone(problem(409, "Table is taken.")));

      expect(result).toMatchObject({
        outcome: "refused",
        saved: "Confirming the booking",
        savedSteps: { confirmed: true },
        error: expect.stringContaining("Confirming the booking was already saved"),
      });
      expect(result).not.toHaveProperty(NOT_EXECUTED);
    });

    it("is unsure, naming the saved step, when a later write times out", async () => {
      const result = await run(halfDone(timedOut()));

      expect(result).toMatchObject({
        outcome: "unsure",
        error: expect.stringMatching(
          /^Confirming the booking was already saved\. Couldn't confirm/
        ),
      });
      expect(result).not.toHaveProperty(NOT_EXECUTED);
    });
  });

  it("hands the thrown error to onError", async () => {
    const onError = vi.fn();
    const failure = timedOut();

    await runWrite({ action: "seat the party", onError }, async () => {
      throw failure;
    });

    expect(onError).toHaveBeenCalledWith(failure);
  });
});

describe("outcomeOfResult", () => {
  it.each(["saved", "refused", "not-executed", "unsure"])("reads %s", (outcome) => {
    expect(outcomeOfResult({ outcome })).toBe(outcome);
  });

  it.each([undefined, null, "saved", {}, { outcome: "done" }])("reads none from %j", (output) => {
    expect(outcomeOfResult(output)).toBeUndefined();
  });
});
