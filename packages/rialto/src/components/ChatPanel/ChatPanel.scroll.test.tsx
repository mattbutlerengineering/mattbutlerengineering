import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { ChatPanel } from "./ChatPanel";
import type { ChatStreamFn } from "./useChatStream.js";

/** A reply the test feeds one line at a time. */
function manualStream() {
  let push: (line: unknown) => void = () => {};
  const stream: ChatStreamFn = async function* () {
    for (;;) {
      yield await new Promise<unknown>((resolve) => {
        push = resolve;
      });
    }
  };
  const text = (content: string) => act(async () => push({ type: "text", content }));
  return { stream, text };
}

/** jsdom has no layout: give the log a height and record where it is scrolled to. */
function fakeLayout(log: HTMLElement) {
  // `late`: a browser reports a scroll a frame after the move, so a test can hold the report back.
  const box = { scrollTop: 0, scrollHeight: 1000, clientHeight: 200, late: false };
  Object.defineProperties(log, {
    scrollTop: { get: () => box.scrollTop },
    scrollHeight: { get: () => box.scrollHeight },
    clientHeight: { get: () => box.clientHeight },
    scrollTo: {
      value: ({ top }: { top: number }) => {
        const next = Math.min(top, box.scrollHeight - box.clientHeight);
        if (next === box.scrollTop) return;
        box.scrollTop = next;
        // A browser reports its own scrolls too, but only the ones that move.
        if (!box.late) log.dispatchEvent(new Event("scroll"));
      },
    },
  });
  const userScrollsTo = (top: number) => {
    box.scrollTop = top;
    fireEvent.scroll(log);
  };
  return { box, userScrollsTo };
}

async function sendText(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLElement,
  value: string
) {
  await user.click(input);
  await user.paste(value);
  await user.keyboard("{Enter}");
}

async function startReply() {
  const user = userEvent.setup();
  const { stream, text } = manualStream();
  const panel = (title?: string) => (
    <ChatPanel
      standalone
      onClose={() => {}}
      api="/api/gen/agent"
      stream={stream}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
      headerTitle={title}
    />
  );
  const { rerender } = render(panel());
  // A render that brings nothing new to the log, so nothing scrolls it.
  const renderAgain = () => rerender(panel("Tonight"));
  const layout = fakeLayout(screen.getByRole("group", { name: "Chat" }));
  const input = screen.getByRole("textbox", { name: /chat input/i });
  await sendText(user, input, "Who is in tonight?");
  await text("Tonight: ");
  return { user, input, text, renderAgain, ...layout };
}

describe("ChatPanel log scrolling (#11440)", () => {
  it("follows the reply while the log is at the bottom", async () => {
    const { box, text } = await startReply();
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(1200);
  });

  it("stays where staff scrolled to while the reply keeps streaming", async () => {
    const { box, text, userScrollsTo } = await startReply();
    userScrollsTo(0);
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(0);
  });

  // A real browser delivers the wheel before the scroll it causes, so the next chunk can land
  // in between and pull the log back before it has moved.
  it("stops following as soon as the wheel turns up, before the log has moved", async () => {
    const { box, text } = await startReply();
    fireEvent.wheel(screen.getByRole("group", { name: "Chat" }), { deltaY: -100 });
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(800);
  });

  // The same gap on the way back: more text lands while the log is still travelling to what
  // was its end, so it never measures as being there.
  it("follows again as soon as the wheel asks to go past the end", async () => {
    const { box, text, userScrollsTo } = await startReply();
    userScrollsTo(0);
    fireEvent.wheel(screen.getByRole("group", { name: "Chat" }), { deltaY: 5000 });
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(1200);
  });

  it("follows again once staff scroll back to the bottom", async () => {
    const { box, text, userScrollsTo } = await startReply();
    userScrollsTo(0);
    userScrollsTo(800);
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(1200);
  });

  it("follows again when staff send another message", async () => {
    const { user, input, box, userScrollsTo } = await startReply();
    userScrollsTo(0);
    await sendText(user, input, "And tomorrow?");
    expect(box.scrollTop).toBe(800);
  });
});

const BAR = { type: "action_request", actionId: "b1", toolName: "seat", toolInput: {} };
const CARD = { ...BAR, fields: [{ field: "table", kind: "text", label: "Table", value: "4" }] };

describe("ChatPanel log scrolling follow-ups (#11468)", () => {
  it("stays put after an upward scroll that ends close to the bottom", async () => {
    const { box, text, userScrollsTo } = await startReply();
    userScrollsTo(790);
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(790);
  });

  // The browser moves the log up by itself when its content shrinks.
  it("keeps following when the content shrinks under the log", async () => {
    const { box, text, userScrollsTo } = await startReply();
    box.scrollHeight = 900;
    userScrollsTo(700);
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(1200);
  });

  // A browser reports that move a frame later, by which time the reply may have grown the log
  // again, so the late event no longer finds it at the end (#14128).
  it("keeps following when the shrink is reported after the log has grown again", async () => {
    const { box, text } = await startReply();
    box.scrollHeight = 900;
    box.scrollTop = 700;
    await text("Ines at 7. ");
    box.scrollHeight = 1400;
    fireEvent.scroll(screen.getByRole("group", { name: "Chat" }));
    await text("Marco at 8. ");
    expect(box.scrollTop).toBe(1200);
  });

  it("stops following a scroll up that is reported after a render with nothing new", async () => {
    const { box, text, renderAgain } = await startReply();
    box.scrollTop = 790;
    renderAgain();
    fireEvent.scroll(screen.getByRole("group", { name: "Chat" }));
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(790);
  });

  // Touch, keys and the scrollbar move the log before the browser says so (#14141).
  it("stops following a scroll up whose event arrives after the next chunk", async () => {
    const { box, text } = await startReply();
    box.scrollTop = 500;
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(500);
    fireEvent.scroll(screen.getByRole("group", { name: "Chat" }));
    await text("Marco at 8. ");
    expect(box.scrollTop).toBe(500);
  });

  // A resize, a rotation or a closing keyboard makes the log taller, and the browser moves it up
  // by itself without the panel rendering.
  it("keeps following when a taller log is reported after the next chunk", async () => {
    const { box, text } = await startReply();
    box.clientHeight = 300;
    box.scrollTop = 700;
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    fireEvent.scroll(screen.getByRole("group", { name: "Chat" }));
    box.scrollHeight = 1600;
    await text("Marco at 8. ");
    expect(box.scrollTop).toBe(1300);
  });

  it("keeps following when a taller log is reported before the next chunk renders", async () => {
    const { box, text } = await startReply();
    box.clientHeight = 300;
    box.scrollTop = 700;
    box.scrollHeight = 1400;
    fireEvent.scroll(screen.getByRole("group", { name: "Chat" }));
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(1100);
  });

  it("sees that move when the follow's own scroll has not been reported either", async () => {
    const { box, text } = await startReply();
    box.late = true;
    box.scrollHeight = 1400;
    await text("Ines at 7. ");
    box.scrollTop = 1100;
    box.scrollHeight = 1600;
    await text("Marco at 8. ");
    expect(box.scrollTop).toBe(1100);
  });

  it("does not pull a reader down when they type before their scroll is reported", async () => {
    const { user, input, box } = await startReply();
    box.scrollTop = 500;
    await user.type(input, "a");
    expect(box.scrollTop).toBe(500);
  });

  // The history view replaces the log, and the new one starts at the top.
  it("follows in the log that comes back after the history view", async () => {
    const user = userEvent.setup();
    const { stream, text } = manualStream();
    render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
        history={{ conversations: [], onOpen() {}, onNew() {}, onDelete() {} }}
      />
    );
    const log = () => screen.getByRole("group", { name: "Chat" });
    fakeLayout(log());
    await sendText(user, screen.getByRole("textbox", { name: /chat input/i }), "Who is in?");
    await text("Tonight: ");
    await user.click(screen.getByRole("button", { name: "History" }));
    // A browser has laid the new log out, taller than its box, by the time anything measures it.
    const height = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(1000);
    await user.click(screen.getByRole("button", { name: /back to chat/i }));
    height.mockRestore();
    const { box } = fakeLayout(log());
    await text("Ines at 7. ");
    expect(box.scrollTop).toBe(800);
  });

  it("stays at the end when the composer grows and the log gets shorter", async () => {
    const { user, input, box } = await startReply();
    box.clientHeight = 150;
    await user.type(input, "a");
    expect(box.scrollTop).toBe(850);
  });

  it("leaves a reader who scrolled up where they are while they type", async () => {
    const { user, input, box, userScrollsTo } = await startReply();
    userScrollsTo(0);
    box.clientHeight = 150;
    await user.type(input, "a");
    expect(box.scrollTop).toBe(0);
  });

  it.each([
    ["confirm bar", "Confirm", BAR],
    ["confirm bar", "Cancel", BAR],
    ["proposal card", "Confirm", CARD],
    ["proposal card", "Cancel", CARD],
  ])("follows again after %s %s, so the result is in view", async (_where, name, proposal) => {
    const user = userEvent.setup();
    const stream = vi
      .fn<ChatStreamFn>()
      .mockImplementationOnce(async function* () {
        yield proposal;
      })
      .mockImplementation(async function* () {
        yield { type: "text", content: "Seated." };
      });
    render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
      />
    );
    const { box, userScrollsTo } = fakeLayout(screen.getByRole("group", { name: "Chat" }));
    await sendText(user, screen.getByRole("textbox", { name: /chat input/i }), "seat them");
    userScrollsTo(0);
    box.scrollHeight = 1400;

    await user.click(screen.getByRole("button", { name: new RegExp(`^${name} action`, "i") }));

    expect(box.scrollTop).toBe(1200);
  });
});

describe("ChatPanel jump-to-latest pill and external agent state (#13633)", () => {
  it("shows 'New reply' when scrolled up and new tokens arrive, re-engages follow on click, and keeps one live region", async () => {
    const { box, text, userScrollsTo, user } = await startReply();
    expect(screen.queryByRole("button", { name: /new reply/i })).toBeNull();
    userScrollsTo(0);
    // Nothing new has arrived yet after scrolling up.
    expect(screen.queryByRole("button", { name: /new reply/i })).toBeNull();

    box.scrollHeight = 1400;
    await text("Marco at 8. ");

    const pill = screen.getByRole("button", { name: /new reply/i });
    expect(pill).toHaveAttribute("data-jump-kind", "reply");
    expect(screen.getAllByRole("status")).toHaveLength(1);

    await user.click(pill);
    expect(box.scrollTop).toBe(1200);
    expect(screen.queryByRole("button", { name: /new reply/i })).toBeNull();
  });

  it("shows 'Waiting for approval' when a proposal arrives while scrolled up", async () => {
    const user = userEvent.setup();
    let push: (line: unknown) => void = () => {};
    const stream: ChatStreamFn = async function* () {
      for (;;) {
        yield await new Promise<unknown>((resolve) => {
          push = resolve;
        });
      }
    };
    render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
      />
    );
    const { userScrollsTo } = fakeLayout(screen.getByRole("group", { name: "Chat" }));
    await sendText(user, screen.getByRole("textbox", { name: /chat input/i }), "Seat them");
    await act(async () => push({ type: "text", content: "One moment." }));
    userScrollsTo(0);
    await act(async () => push(CARD));

    const pill = screen.getByRole("button", { name: /waiting for approval/i });
    expect(pill).toHaveAttribute("data-jump-kind", "approval");
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("emits onAgentStateChange for working, awaitingApproval, and unread when closed", async () => {
    const user = userEvent.setup();
    const onAgentStateChange = vi.fn();
    let push: (line: unknown) => void = () => {};
    const stream: ChatStreamFn = async function* () {
      for (;;) {
        yield await new Promise<unknown>((resolve) => {
          push = resolve;
        });
      }
    };
    const { rerender } = render(
      <ChatPanel
        open
        mode="docked"
        onClose={() => {}}
        onAgentStateChange={onAgentStateChange}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
      />
    );

    await sendText(user, screen.getByRole("textbox", { name: /chat input/i }), "Seat them");
    expect(onAgentStateChange).toHaveBeenLastCalledWith({
      status: "working",
      pendingCount: 0,
      hasUnread: false,
    });

    rerender(
      <ChatPanel
        open={false}
        mode="docked"
        onClose={() => {}}
        onAgentStateChange={onAgentStateChange}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
      />
    );
    await act(async () => push(CARD));

    expect(onAgentStateChange).toHaveBeenLastCalledWith({
      status: "awaitingApproval",
      pendingCount: 1,
      hasUnread: true,
    });
  });

  it("pre-seeds the composer from draftSeed when its id changes", () => {
    const stream: ChatStreamFn = async function* () {};
    const { rerender } = render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
        draftSeed={{ id: "nudge-1", text: "What should we do about 4 covers over cap?" }}
      />
    );
    const input = screen.getByRole("textbox", { name: /chat input/i });
    expect(input).toHaveValue("What should we do about 4 covers over cap?");

    rerender(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
        draftSeed={{ id: "nudge-2", text: "Review VIP arrivals tonight" }}
      />
    );
    expect(input).toHaveValue("Review VIP arrivals tonight");
  });
});
