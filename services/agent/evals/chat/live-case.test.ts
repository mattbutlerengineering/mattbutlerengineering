import { describe, it, expect } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { callsOf, outputOf, runCaseTurn } from "./live-case.js";
import { parseCases } from "./load.js";

const [base] = parseCases([
  {
    id: "ask",
    synthetic: true,
    category: "clarification",
    request: "Do we have room for 4 on Friday night?",
    context: { venueId: "v", timeZone: "UTC", now: "2026-12-13T18:00:00Z" },
    expect: { calls: [{ tool: "ask_choice" }] },
    notes: "",
  },
]);
if (!base) throw new Error("fixture");

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/** Calls `ask_choice` with `input` on the first step (after `opening`, if any), then answers in text. */
function askingModel(input: unknown, opening = "", closing = "Which service?") {
  let step = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => {
      step += 1;
      return step === 1
        ? {
            content: [
              ...(opening ? [{ type: "text" as const, text: opening }] : []),
              {
                type: "tool-call" as const,
                toolCallId: "c1",
                toolName: "ask_choice",
                input: JSON.stringify(input),
              },
            ],
            finishReason: { unified: "tool-calls" as const, raw: "tool_use" },
            usage,
            warnings: [],
          }
        : {
            content: [{ type: "text" as const, text: closing }],
            finishReason: { unified: "stop" as const, raw: "stop" },
            usage,
            warnings: [],
          };
    },
  });
}

const options = [
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
];

describe("runCaseTurn", () => {
  it("sends no tools after ask_choice asked a question (#14095)", async () => {
    const model = askingModel({ prompt: "Which service?", options });
    const result = await runCaseTurn(base, { model, codeModeEnabled: false });
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(model.doGenerateCalls[1]?.toolChoice).toEqual({ type: "none" });
    expect(callsOf(result).map((c) => c.name)).toEqual(["ask_choice"]);
  });

  it("keeps the tools when ask_choice emitted no question, as production does", async () => {
    const model = askingModel({ prompt: "Which service?", options: [] });
    await runCaseTurn(base, { model, codeModeEnabled: false });
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(model.doGenerateCalls[1]?.toolChoice).toEqual({ type: "auto" });
    expect(model.doGenerateCalls[1]?.tools?.length).toBeGreaterThan(0);
  });

  it("records the model step each call was made in", async () => {
    const model = askingModel({ prompt: "Which service?", options });
    const result = await runCaseTurn(base, { model, codeModeEnabled: false });
    expect(callsOf(result).map((c) => c.step)).toEqual([0]);
  });

  it("forces ask_choice first when only a part of day is named, as production does", async () => {
    const model = askingModel({ prompt: "Which service?", options });
    await runCaseTurn(base, { model, codeModeEnabled: false });
    expect(model.doGenerateCalls[0]?.toolChoice).toEqual({ type: "tool", toolName: "ask_choice" });
    expect(model.doGenerateCalls[0]?.tools?.map((t) => t.name)).toEqual(["ask_choice"]);
  });
});

describe("outputOf", () => {
  const question = { prompt: "Which service?", options };
  const textOf = async (opening: string, closing: string) => {
    const model = askingModel(question, opening, closing);
    return outputOf(await runCaseTurn(base, { model, codeModeEnabled: false })).text;
  };

  it("carries every step's text, as staff see it (#14186)", async () => {
    expect(await textOf("Friday is June 5.", "Which service?")).toBe(
      "Friday is June 5.\n\nWhich service?"
    );
  });

  it("leaves out text the chat strips before staff see it (#14186)", async () => {
    expect(await textOf("ReservationList(items=[])Checking now.", "Which service?")).toBe(
      "Checking now.\n\nWhich service?"
    );
    const sentence = "Let me check the tables for Friday night.";
    expect(await textOf(sentence, `${sentence} Which service?`)).toBe(
      `${sentence}\n\nWhich service?`
    );
  });

  it("carries the calls, step count and tokens", async () => {
    const model = askingModel(question);
    const out = outputOf(await runCaseTurn(base, { model, codeModeEnabled: false }));
    expect(out.calls.map((c) => c.name)).toEqual(["ask_choice"]);
    expect(out.steps).toBe(2);
    expect(out.tokens).toBe(4);
  });
});
