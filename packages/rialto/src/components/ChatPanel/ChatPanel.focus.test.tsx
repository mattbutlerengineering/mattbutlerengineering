import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ChatPanel, type ChatPanelProps } from "./ChatPanel";
import type { ChatStreamFn } from "./useChatStream.js";

const stream = vi.fn<ChatStreamFn>();

function lines(...items: unknown[]): AsyncIterable<unknown> {
  return (async function* () {
    yield* items;
  })();
}

/** Never ends on its own: stays streaming until stopped. */
// eslint-disable-next-line require-yield
const hanging: ChatStreamFn = async function* () {
  await new Promise(() => {});
};

const props = {
  api: "/api/gen/agent",
  stream,
  domainContext: { schemas: [] },
  getAccessToken: () => "token",
} satisfies Partial<ChatPanelProps>;

const fields = [{ field: "partySize", kind: "partySize", label: "Party size", value: 4 }];
const card = {
  type: "action_request",
  actionId: "a1",
  toolName: "create_reservation",
  toolInput: { partySize: 4 },
  fields,
};
const bar = {
  type: "action_request",
  actionId: "b1",
  toolName: "seat_party",
  toolInput: { tableId: "t1" },
};

const composer = () => screen.getByRole("textbox", { name: /chat input/i });
const button = (name: string) => screen.getByRole("button", { name });

function renderPanel(extra: Partial<ChatPanelProps> = {}) {
  const user = userEvent.setup();
  render(<ChatPanel {...props} standalone onClose={() => {}} {...extra} />);
  return user;
}

async function sendMessage(user: ReturnType<typeof userEvent.setup>) {
  await user.type(composer(), "Book Ines{Enter}");
}

describe("ChatPanel keyboard focus (#11441)", () => {
  beforeEach(() => {
    stream.mockReset();
    stream.mockImplementation(() => lines({ type: "text", content: "Done." }));
  });

  it("moves to the composer after a suggestion is picked", async () => {
    const user = renderPanel({ suggestions: ["How does tonight look?"] });
    await user.click(button("How does tonight look?"));
    expect(composer()).toHaveFocus();
  });

  it("moves to the composer after Send", async () => {
    stream.mockImplementation(hanging);
    const user = renderPanel();
    await user.type(composer(), "Book Ines");
    await user.click(button("Send"));
    expect(composer()).toHaveFocus();
  });

  it("moves to the composer after Stop", async () => {
    stream.mockImplementation(hanging);
    const user = renderPanel();
    await sendMessage(user);
    await user.click(button("Stop"));
    expect(composer()).toHaveFocus();
  });

  it("moves to the composer after Try again", async () => {
    stream.mockImplementationOnce(() =>
      // eslint-disable-next-line require-yield
      (async function* () {
        throw new Error("It failed");
      })()
    );
    const user = renderPanel();
    await sendMessage(user);
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(composer()).toHaveFocus();
  });

  it.each([
    ["a proposal card", card, "Confirm action"],
    ["a proposal card", card, "Cancel action"],
    ["the confirm bar", bar, "Confirm action"],
    ["the confirm bar", bar, "Cancel action"],
  ])("moves to the composer from %s (%#)", async (_where, proposal, name) => {
    stream.mockImplementationOnce(() => lines(proposal));
    const user = renderPanel();
    await sendMessage(user);
    await user.click(await screen.findByRole("button", { name }));
    await act(async () => {});
    expect(composer()).toHaveFocus();
  });

  it("moves to the composer after New chat", async () => {
    const user = renderPanel({ storageKey: "focus-test" });
    await sendMessage(user);
    await user.click(await screen.findByRole("button", { name: "New chat" }));
    expect(composer()).toHaveFocus();
  });

  it("focuses the composer on a standalone panel that asks for it", () => {
    renderPanel({ focusOnMount: true });
    expect(composer()).toHaveFocus();
  });

  it("leaves focus alone on an embedded standalone panel", () => {
    renderPanel();
    expect(composer()).not.toHaveFocus();
  });

  it("focuses the composer, not a suggestion, when the drawer opens", async () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open chat</button>
          <ChatPanel
            {...props}
            open={open}
            onClose={() => setOpen(false)}
            suggestions={["How does tonight look?"]}
          />
        </>
      );
    }
    const user = userEvent.setup();
    render(<Host />);
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
    await user.click(button("Open chat"));
    await waitFor(() => expect(composer()).toHaveFocus());
    // The panel is still off-screen as it slides in: scrolling to the composer would drag the
    // page beside it sideways (#15206).
    for (const [options] of focus.mock.calls) expect(options).toEqual({ preventScroll: true });
    focus.mockRestore();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(button("Open chat")).toHaveFocus());
  });
});
