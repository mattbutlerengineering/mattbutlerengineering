import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useChatStream, type ChatStreamFn } from "./useChatStream.js";

const streamNDJSON = vi.fn<ChatStreamFn>();

function props() {
  return {
    api: "/api/agent",
    stream: streamNDJSON,
    getAccessToken: () => "token",
    domainContext: { schemas: [] },
  };
}

async function* lines<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

const PLAN = {
  type: "plan",
  planId: "p1",
  steps: [
    { id: "a", label: "Find the bookings" },
    { id: "b", label: "Move them" },
  ],
};

describe("useChatStream agent activity", () => {
  beforeEach(() => vi.clearAllMocks());

  it("records each tool call as a step and settles it when the tool completes", async () => {
    streamNDJSON.mockReturnValueOnce(
      lines([
        { type: "tool_status", tool: "list_bookings", status: "running" },
        { type: "tool_status", tool: "list_bookings", status: "complete" },
        { type: "tool_status", tool: "move_booking", status: "running" },
        { type: "tool_status", tool: "move_booking", status: "complete", failed: true },
        { type: "text", content: "Done." },
      ])
    );
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("go");
    });
    expect(result.current.activity.map(({ tool, status }) => [tool, status])).toEqual([
      ["list_bookings", "done"],
      ["move_booking", "failed"],
    ]);
  });

  it("settles a step still running when the reply ends", async () => {
    streamNDJSON.mockReturnValueOnce(
      lines([{ type: "tool_status", tool: "list_bookings", status: "running" }])
    );
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("go");
    });
    expect(result.current.activity.map((s) => s.status)).toEqual(["done"]);
    expect(result.current.activeTool).toBeNull();
  });

  it("starts the steps over on the next request", async () => {
    streamNDJSON
      .mockReturnValueOnce(
        lines([
          { type: "tool_status", tool: "list_bookings", status: "complete" },
          { type: "text", content: "One." },
        ])
      )
      .mockReturnValueOnce(lines([{ type: "text", content: "Two." }]));
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("first");
    });
    expect(result.current.activity).toHaveLength(1);
    await act(async () => {
      await result.current.send("second");
    });
    expect(result.current.activity).toEqual([]);
  });

  it("marks a running step failed when the stream errors", async () => {
    async function* broken() {
      yield { type: "tool_status", tool: "list_bookings", status: "running" };
      throw new Error("boom");
    }
    streamNDJSON.mockReturnValueOnce(broken());
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("go");
    });
    expect(result.current.activity.map((s) => s.status)).toEqual(["failed"]);
  });
});

describe("useChatStream plan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("holds a plan event as a proposed plan", async () => {
    streamNDJSON.mockReturnValueOnce(lines([PLAN, { type: "text", content: "Here is the plan." }]));
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("move the 7pm");
    });
    expect(result.current.plan).toEqual({
      planId: "p1",
      steps: PLAN.steps,
      status: "proposed",
    });
  });

  it("ignores a plan event with no usable steps", async () => {
    streamNDJSON.mockReturnValueOnce(
      lines([
        { type: "plan", planId: "p1", steps: [] },
        { type: "plan", planId: "p2", steps: [{ id: 1, label: "x" }] },
        { type: "plan", steps: [{ id: "a", label: "x" }] },
        { type: "text", content: "Hi." },
      ])
    );
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("go");
    });
    expect(result.current.plan).toBeNull();
  });

  it("sends Proceed as the next user turn, runs the plan, and finishes it with the reply", async () => {
    streamNDJSON
      .mockReturnValueOnce(lines([PLAN, { type: "text", content: "Plan." }]))
      .mockReturnValueOnce(lines([{ type: "text", content: "All moved." }]));
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("move the 7pm");
    });
    await act(async () => {
      await result.current.answerPlan("p1", "proceed");
    });
    const body = streamNDJSON.mock.calls[1]![0].body as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages.at(-1)).toEqual({ role: "user", content: "Go ahead with the plan." });
    expect(result.current.plan?.status).toBe("done");
  });

  it("sends Cancel as the next user turn and drops the plan", async () => {
    streamNDJSON
      .mockReturnValueOnce(lines([PLAN, { type: "text", content: "Plan." }]))
      .mockReturnValueOnce(lines([{ type: "text", content: "Cancelled." }]));
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("move the 7pm");
    });
    await act(async () => {
      await result.current.answerPlan("p1", "cancel");
    });
    const body = streamNDJSON.mock.calls[1]![0].body as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages.at(-1)?.content).toBe("Cancel the plan.");
    expect(result.current.plan).toBeNull();
  });

  it("ignores an answer for a plan that is not the current one", async () => {
    streamNDJSON.mockReturnValueOnce(lines([PLAN, { type: "text", content: "Plan." }]));
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("go");
    });
    await act(async () => {
      await result.current.answerPlan("other", "proceed");
    });
    expect(streamNDJSON).toHaveBeenCalledTimes(1);
    expect(result.current.plan?.status).toBe("proposed");
  });

  it("drops an unanswered plan when staff type something else", async () => {
    streamNDJSON
      .mockReturnValueOnce(lines([PLAN, { type: "text", content: "Plan." }]))
      .mockReturnValueOnce(lines([{ type: "text", content: "Sure." }]));
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("go");
    });
    await act(async () => {
      await result.current.send("actually, never mind");
    });
    expect(result.current.plan).toBeNull();
  });

  it("drops the plan on a new chat", async () => {
    streamNDJSON.mockReturnValueOnce(lines([PLAN, { type: "text", content: "Plan." }]));
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("go");
    });
    act(() => result.current.reset());
    expect(result.current.plan).toBeNull();
    expect(result.current.activity).toEqual([]);
  });
});
