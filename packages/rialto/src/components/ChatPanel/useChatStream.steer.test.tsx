import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useChatStream, type ChatStreamFn } from "./useChatStream.js";

describe("useChatStream steer (#13632)", () => {
  it("merges steering note into trailing user message when aborted before any assistant text", async () => {
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    let releaseFirst: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const stream: ChatStreamFn = async function* (req) {
      bodies.push(req.body as { messages: Array<{ role: string; content: string }> });
      if (bodies.length === 1) {
        await gate;
        yield { type: "text", content: "never" };
      } else {
        yield { type: "text", content: "Got both." };
      }
    };

    const { result } = renderHook(() =>
      useChatStream({
        api: "/api/gen/agent",
        stream,
        domainContext: { schemas: [] },
        getAccessToken: () => "tok",
      })
    );

    let firstPromise: Promise<void> | undefined;
    await act(async () => {
      firstPromise = result.current.send("Check Friday");
    });

    await act(async () => {
      await result.current.steer("Actually check Saturday");
    });
    releaseFirst();
    await act(async () => {
      await firstPromise;
    });

    expect(bodies).toHaveLength(2);
    expect(bodies[1]?.messages).toEqual([
      { role: "user", content: "Check Friday\n\nActually check Saturday" },
    ]);
  });

  it("queues instead of aborting when a confirmed write is in flight", async () => {
    let releaseConfirm: () => void = () => {};
    const confirmGate = new Promise<void>((resolve) => {
      releaseConfirm = resolve;
    });
    let callCount = 0;

    const stream: ChatStreamFn = async function* () {
      callCount += 1;
      if (callCount === 1) {
        yield {
          type: "action_request",
          actionId: "a1",
          toolName: "modify_reservation",
          toolInput: { partySize: 4 },
          fields: [{ field: "partySize", kind: "partySize", label: "Party size", value: 4 }],
        };
      } else if (callCount === 2) {
        await confirmGate;
        yield { type: "tool_status", tool: "modify_reservation", status: "complete" };
        yield { type: "text", content: "Saved." };
      } else {
        yield { type: "text", content: "Follow-up handled." };
      }
    };

    const { result } = renderHook(() =>
      useChatStream({
        api: "/api/gen/agent",
        stream,
        domainContext: { schemas: [] },
        getAccessToken: () => "tok",
      })
    );

    await act(async () => {
      await result.current.send("Update to 4");
    });

    let confirmPromise: Promise<void> | undefined;
    await act(async () => {
      confirmPromise = result.current.confirmAction("a1", { partySize: 4 });
    });

    await act(async () => {
      await result.current.steer("Also check Saturday");
    });

    // Steer queued behind the confirmed write instead of aborting it.
    expect(result.current.queued).toBe("Also check Saturday");
    expect(callCount).toBe(2);

    releaseConfirm();
    await act(async () => {
      await confirmPromise;
    });

    expect(callCount).toBe(3);
  });
});
