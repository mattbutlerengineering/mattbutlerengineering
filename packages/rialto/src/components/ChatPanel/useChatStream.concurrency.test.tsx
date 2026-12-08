import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useChatStream, type ChatStreamFn } from "./useChatStream.js";

const stream = vi.fn<ChatStreamFn>();
const KEY = "chat:concurrency";

const props = () => ({
  api: "/api/gen/agent",
  stream,
  getAccessToken: () => "test-token",
  domainContext: { schemas: [] },
});

async function* lines(...items: unknown[]): AsyncGenerator<unknown> {
  yield* items;
}

/** A reply that waits for `end()` before it yields anything. */
function held(...items: unknown[]) {
  let end!: () => void;
  const gate = new Promise<void>((resolve) => (end = resolve));
  async function* reply(): AsyncGenerator<unknown> {
    await gate;
    yield* items;
  }
  return { stream: reply(), end };
}

const tick = () => new Promise((resolve) => setTimeout(resolve));

const proposal = (actionId: string, guestName: string) => ({
  type: "action_request",
  actionId,
  toolName: "create_reservation",
  toolInput: { guestName },
  fields: [{ field: "guestName", kind: "text", label: "Guest", value: guestName }],
});
const SAVED = { type: "tool_status", tool: "create_reservation", status: "complete" };

describe("useChatStream concurrency", () => {
  beforeEach(() => {
    stream.mockReset();
    sessionStorage.clear();
  });

  it("does not abort a confirm in flight when a second card is confirmed (#11432)", async () => {
    const first = held(SAVED);
    stream
      .mockReturnValueOnce(lines(proposal("a1", "Ada"), proposal("a2", "Bob")))
      .mockReturnValueOnce(first.stream)
      .mockReturnValueOnce(lines(SAVED));
    const { result } = renderHook(() => useChatStream(props()));
    await act(async () => {
      await result.current.send("book both");
    });

    let confirming!: Promise<void>;
    await act(async () => {
      confirming = result.current.confirmAction("a1");
      await tick();
      await result.current.confirmAction("a2");
    });

    expect(stream).toHaveBeenCalledTimes(2);
    expect(stream.mock.calls[1]![0].signal?.aborted).toBe(false);
    expect(result.current.proposals.map((p) => p.action.actionId)).toEqual(["a1", "a2"]);

    await act(async () => {
      first.end();
      await confirming;
    });
    // Once the first reports, the second can be confirmed.
    await act(async () => {
      await result.current.confirmAction("a2");
    });
    expect(result.current.saved.map((s) => s.action.actionId)).toEqual(["a1", "a2"]);
  });

  describe("a confirm in flight in another chat on the same key (#11431)", () => {
    function surfaces() {
      const returned = vi.fn();
      const options = { ...props(), storageKey: KEY, onQueueReturned: returned };
      const drawer = renderHook(() => useChatStream(options));
      const page = renderHook(() => useChatStream(options));
      return { drawer, page, returned };
    }
    const contents = (body: unknown) =>
      (body as { messages: { content: string }[] }).messages.map((m) => m.content);

    it("sends nothing from here until the write reports, and hands the text back", async () => {
      const write = held(SAVED, { type: "text", content: "Booked." });
      stream
        .mockReturnValueOnce(lines({ type: "text", content: "Ready?" }, proposal("a1", "Ada")))
        .mockReturnValueOnce(write.stream)
        .mockReturnValueOnce(lines({ type: "text", content: "Six." }));
      const { drawer, page, returned } = surfaces();
      await act(async () => {
        await drawer.result.current.send("book Ada");
      });
      let confirming!: Promise<void>;
      await act(async () => {
        confirming = drawer.result.current.confirmAction("a1");
        await tick();
      });
      expect(page.result.current.isConfirmingElsewhere).toBe(true);
      expect(drawer.result.current.isConfirmingElsewhere).toBe(false);

      await act(async () => {
        await page.result.current.send("how many tables?");
      });
      expect(stream).toHaveBeenCalledTimes(2);
      expect(returned).toHaveBeenCalledWith("how many tables?");
      expect(page.result.current.messages.map((m) => m.content)).toEqual(["book Ada", "Ready?"]);

      await act(async () => {
        write.end();
        await confirming;
      });
      expect(page.result.current.isConfirmingElsewhere).toBe(false);
      await act(async () => {
        await page.result.current.send("how many tables?");
      });
      // The model hears how the write went before it hears the next question.
      expect(contents(stream.mock.calls[2]![0].body)).toEqual([
        "book Ada",
        "Ready?",
        "Booked.",
        "how many tables?",
      ]);
    });

    /** `page` is mid-reply when `drawer` confirms its write. */
    async function confirmDuringOtherReply(other: AsyncIterable<unknown>) {
      const write = held(SAVED);
      stream
        .mockReturnValueOnce(lines(proposal("a1", "Ada")))
        .mockReturnValueOnce(other)
        .mockReturnValueOnce(write.stream);
      const chats = surfaces();
      await act(async () => {
        await chats.drawer.result.current.send("book Ada");
      });
      let replying!: Promise<void>;
      await act(async () => {
        replying = chats.page.result.current.send("tonight?");
        await tick();
        void chats.drawer.result.current.confirmAction("a1");
        await tick();
      });
      return { ...chats, replying, write };
    }

    it("hands back a message queued here instead of sending it", async () => {
      const reply = held({ type: "text", content: "Two bookings." });
      const { page, returned, replying, write } = await confirmDuringOtherReply(reply.stream);
      await act(async () => {
        await page.result.current.send("and tomorrow?");
        reply.end();
        await replying;
      });

      expect(stream).toHaveBeenCalledTimes(3);
      expect(returned).toHaveBeenCalledWith("and tomorrow?");
      await act(async () => {
        write.end();
        await tick();
      });
    });

    it("does not confirm a second write from here", async () => {
      const reply = held(proposal("b1", "Bob"));
      const { page, replying, write } = await confirmDuringOtherReply(reply.stream);
      await act(async () => {
        reply.end();
        await replying;
      });
      await act(async () => {
        await page.result.current.confirmAction("b1");
      });

      expect(stream).toHaveBeenCalledTimes(3);
      expect(page.result.current.proposals.map((p) => p.action.actionId)).toEqual(["b1"]);
      await act(async () => {
        write.end();
        await tick();
      });
    });

    it("does not retry a failed reply from here", async () => {
      let fail!: (reason: Error) => void;
      const failing: AsyncIterable<unknown> = {
        [Symbol.asyncIterator]: () => ({
          next: () => new Promise<never>((_resolve, reject) => (fail = reject)),
        }),
      };
      const { page, replying, write } = await confirmDuringOtherReply(failing);
      await act(async () => {
        fail(new Error("offline"));
        await replying;
      });
      expect(page.result.current.error?.message).toBe("offline");
      await act(async () => {
        await page.result.current.retry();
      });

      expect(stream).toHaveBeenCalledTimes(3);
      await act(async () => {
        write.end();
        await tick();
      });
    });
  });

  // A chat that has answered a proposal of its own manages the marks from then on. Taking in the
  // other chat's turns makes it save twice, and the second save must not clear that chat's mark.
  it("keeps another chat's in-flight mark through its own later saves (#11484)", async () => {
    const mine = held({ type: "text", content: "Busy." });
    const write = held(SAVED);
    stream
      .mockReturnValueOnce(lines(proposal("b1", "Bob")))
      .mockReturnValueOnce(mine.stream)
      .mockReturnValueOnce(lines(proposal("a1", "Ada")))
      .mockReturnValueOnce(write.stream);
    const options = { ...props(), storageKey: KEY };
    const drawer = renderHook(() => useChatStream(options));
    const page = renderHook(() => useChatStream(options));
    await act(async () => {
      await page.result.current.send("book Bob");
    });
    await act(async () => page.result.current.cancelAction("b1"));
    let replying!: Promise<void>;
    await act(async () => {
      replying = page.result.current.send("how busy are we?");
      await tick();
    });
    await act(async () => {
      await drawer.result.current.send("book Ada");
    });
    await act(async () => {
      void drawer.result.current.confirmAction("a1");
      await tick();
    });
    const marked = JSON.parse(sessionStorage.getItem(KEY)!).unconfirmed;
    expect(marked).toHaveLength(1);

    await act(async () => {
      mine.end();
      await replying;
    });

    expect(JSON.parse(sessionStorage.getItem(KEY)!).unconfirmed).toEqual(marked);
    await act(async () => {
      write.end();
      await tick();
    });
  });

  it.each([
    ["saved", [SAVED], 0],
    ["not saved", [], 1],
  ])(
    "says nothing about a write still in flight in a chat that remounted, then it is %s (#11484)",
    async (_outcome, report, notes) => {
      const write = held(...report);
      stream.mockReturnValueOnce(lines(proposal("a1", "Ada"))).mockReturnValueOnce(write.stream);
      const options = { ...props(), storageKey: KEY };
      const first = renderHook(() => useChatStream(options));
      await act(async () => {
        await first.result.current.send("book Ada");
      });
      await act(async () => {
        void first.result.current.confirmAction("a1");
        await tick();
      });
      first.unmount();

      const second = renderHook(() => useChatStream(options));
      const noted = () => second.result.current.messages.filter((m) => m.note);
      expect(noted()).toEqual([]);

      await act(async () => {
        write.end();
        await tick();
      });
      expect(noted()).toHaveLength(notes);
    }
  );

  // A confirm-bar write leaves the pending list as it is confirmed, and its chat's error goes
  // with the chat, so only a note on the proposing reply can still say how it went.
  const timedOut = Object.assign(new Error("Too long."), { name: "StreamTimeoutError" });
  const menuSaved = { type: "tool_status", tool: "create_menu", status: "complete" };

  it.each([
    ["the request fails", [], new Error("offline"), 1],
    ["the request times out", [], timedOut, 1],
    ["the reply ends with no report", [{ type: "text", content: "Hmm." }], undefined, 1],
    ["the write fails on the server", [{ ...menuSaved, failed: true }], undefined, 1],
    ["the write is only held again", [{ ...menuSaved, pending: true }], undefined, 1],
    ["the write is saved", [menuSaved], undefined, 0],
    ["the request fails after the save", [menuSaved], new Error("offline"), 0],
  ])(
    "keeps the outcome of a confirm-bar write whose chat remounted, when %s (#11484)",
    async (_when, report, failure, notes) => {
      let end!: () => void;
      const gate = new Promise<void>((resolve) => (end = resolve));
      async function* write(): AsyncGenerator<unknown> {
        await gate;
        yield* report;
        if (failure) throw failure;
      }
      const bar = { type: "action_request", actionId: "m1", toolName: "create_menu" };
      stream.mockReturnValueOnce(lines(bar)).mockReturnValueOnce(write());
      const options = { ...props(), storageKey: KEY };
      const first = renderHook(() => useChatStream(options));
      await act(async () => {
        await first.result.current.send("add a brunch menu");
      });
      await act(async () => {
        void first.result.current.confirmAction();
        await tick();
      });
      first.unmount();
      const second = renderHook(() => useChatStream(options));
      const unsaved = (chat: typeof second) =>
        chat.result.current.messages.filter((m) => m.note?.includes("confirm the save"));
      expect(unsaved(second)).toEqual([]);

      await act(async () => {
        end();
        await tick();
      });

      expect(unsaved(second)).toHaveLength(notes);
      // And it is stored, for a chat that opens later.
      second.unmount();
      expect(unsaved(renderHook(() => useChatStream(options)))).toHaveLength(notes);
    }
  );
});
