import { toQuestion } from "./chatStreamWire";

describe("toQuestion", () => {
  it("carries the recommended option and its reason (#12617)", () => {
    const q = toQuestion({
      type: "question",
      id: "q1",
      prompt: "Which service?",
      options: [
        { value: "lunch", label: "Lunch" },
        { value: "dinner", label: "Dinner" },
      ],
      recommended: 1,
      why: "Most guests book dinner",
    });
    expect(q).toMatchObject({
      recommended: "dinner",
      recommendedReason: "Most guests book dinner",
    });
  });

  it("reads the agent's option ids as values", () => {
    const q = toQuestion({
      type: "question",
      id: "q1",
      prompt: "Which?",
      options: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
      ],
    });
    expect(q?.options).toEqual([
      { value: "a", label: "A" },
      { value: "b", label: "B" },
    ]);
  });

  it("ignores a recommended index outside the options", () => {
    const q = toQuestion({
      type: "question",
      id: "q1",
      prompt: "Which?",
      options: [{ value: "a", label: "A" }],
      recommended: 4,
    });
    expect(q).not.toHaveProperty("recommended");
  });
});
