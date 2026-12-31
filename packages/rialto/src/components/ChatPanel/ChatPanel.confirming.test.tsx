import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ChatPanel } from "./ChatPanel";
import type { ChatStreamFn } from "./useChatStream.js";

const stream = vi.fn<ChatStreamFn>();
// One key per test: a confirm that never reports outlives the panels that unmount.
let testCount = 0;

async function* lines(...items: unknown[]): AsyncGenerator<unknown> {
  yield* items;
}

/** A reply that never arrives: the confirmed write stays in flight. */
function unanswered(): AsyncIterable<unknown> {
  return { [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }) };
}

const BAR = { type: "action_request", actionId: "b1", toolName: "seat", toolInput: {} };

function panel() {
  const { container } = render(
    <ChatPanel
      standalone
      storageKey={`chat:confirming:${testCount}`}
      onClose={() => {}}
      api="/api/gen/agent"
      stream={stream}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
    />
  );
  return within(container);
}

const composer = (surface: ReturnType<typeof panel>) =>
  surface.getByRole("textbox", { name: /chat input/i });

async function sendText(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLElement,
  value: string
) {
  await user.click(input);
  await user.paste(value);
  await user.keyboard("{Enter}");
}

const CARD = { ...BAR, fields: [{ field: "table", kind: "text", label: "Table", value: "4" }] };

/** A reply that waits for `end()`, then yields `items` or throws `failure`. */
function later(items: unknown[], failure?: Error) {
  let end!: () => void;
  const gate = new Promise<void>((resolve) => (end = resolve));
  async function* reply(): AsyncGenerator<unknown> {
    await gate;
    if (failure) throw failure;
    yield* items;
  }
  return { stream: reply(), end: () => act(async () => end()) };
}

/** A reply that yields `item` and never ends. */
async function* stillReplying(item: unknown): AsyncGenerator<unknown> {
  yield item;
  await new Promise<never>(() => {});
}

/** The drawer confirms a write while the page's own reply, sent earlier, is still on its way. */
async function heldPage(items: unknown[], failure?: Error) {
  const reply = later(items, failure);
  stream
    .mockReturnValueOnce(lines(BAR))
    .mockReturnValueOnce(reply.stream)
    .mockImplementationOnce(unanswered);
  const user = userEvent.setup();
  const drawer = panel();
  const page = panel();
  await sendText(user, composer(drawer), "seat them");
  await sendText(user, composer(page), "and move Ines");
  await user.click(drawer.getByRole("button", { name: /confirm action/i }));
  await reply.end();
  return { user, page };
}

describe("ChatPanel while a confirmed write is in flight", () => {
  beforeEach(() => {
    stream.mockReset();
    sessionStorage.clear();
    testCount += 1;
  });

  it("says why New chat is disabled and what to do, in every surface (#11435)", async () => {
    stream.mockReturnValueOnce(lines(BAR)).mockImplementationOnce(unanswered);
    const user = userEvent.setup();
    const drawer = panel();
    const page = panel();
    await sendText(user, composer(drawer), "seat them");
    expect(screen.queryByText(/saving a change/i)).not.toBeInTheDocument();

    await user.click(drawer.getByRole("button", { name: /confirm action/i }));

    for (const surface of [drawer, page]) {
      const button = surface.getByRole("button", { name: "New chat" });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(/saving a change.*reload/i);
      expect(surface.getByText(/^saving a change/i)).toBeVisible();
    }
  });

  it("holds Send in another surface, and says why (#11431)", async () => {
    stream.mockReturnValueOnce(lines(BAR)).mockImplementationOnce(unanswered);
    const user = userEvent.setup();
    const drawer = panel();
    const page = panel();
    await sendText(user, composer(drawer), "seat them");
    await user.click(drawer.getByRole("button", { name: /confirm action/i }));

    await sendText(user, composer(page), "how many tables?");

    expect(stream).toHaveBeenCalledTimes(2);
    expect(composer(page)).toHaveValue("how many tables?");
    const send = page.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription(/another chat is saving/i);
    expect(page.getByText(/another chat is saving/i)).toBeVisible();
    // The confirming surface queues as usual and shows no such note.
    expect(drawer.queryByText(/another chat is saving/i)).not.toBeInTheDocument();
  });

  it("holds a proposal card in another surface without a loading state, and says why (#11484)", async () => {
    const { page } = await heldPage([CARD]);

    const confirm = page.getByRole("button", { name: /confirm action/i });
    expect(confirm).toBeDisabled();
    expect(confirm).not.toHaveAttribute("aria-busy");
    expect(confirm).toHaveAccessibleDescription(/another chat is saving.*wait/i);
    const cancel = page.getByRole("button", { name: /cancel action/i });
    expect(cancel).toBeDisabled();
    expect(cancel).toHaveAccessibleDescription(/another chat is saving/i);
  });

  it("holds the confirm bar in another surface, and says why (#11484)", async () => {
    const { page } = await heldPage([BAR]);

    const confirm = page.getByRole("button", { name: /confirm action/i });
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAccessibleDescription(/another chat is saving.*wait/i);
    // Cancelling writes nothing, so it stays available.
    expect(page.getByRole("button", { name: /cancel action/i })).toBeEnabled();
  });

  it("holds Retry in another surface, and says why (#11484)", async () => {
    const { page } = await heldPage([], new Error("Lost the connection."));

    const retry = page.getByRole("button", { name: /try again/i });
    expect(retry).toBeDisabled();
    expect(retry).toHaveAccessibleDescription(/another chat is saving.*wait/i);
  });

  it.each([
    ["proposal card", CARD],
    ["confirm bar", BAR],
  ])("disables Confirm on a %s while its reply is still streaming", async (_where, proposal) => {
    stream.mockReturnValueOnce(stillReplying(proposal));
    const user = userEvent.setup();
    const page = panel();

    await sendText(user, composer(page), "seat them");

    const confirm = page.getByRole("button", { name: /confirm action/i });
    // The proposal card is loading (aria-disabled); the bar is natively disabled.
    expect(confirm.matches(":disabled, [aria-disabled=true]")).toBe(true);
    expect(confirm).not.toHaveAccessibleDescription();
    expect(page.queryByText(/another chat is saving/i)).not.toBeInTheDocument();
  });
});
