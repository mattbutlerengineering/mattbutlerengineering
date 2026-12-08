import { render, screen, within } from "@testing-library/react";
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
    await user.type(composer(drawer), "seat them{Enter}");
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
    await user.type(composer(drawer), "seat them{Enter}");
    await user.click(drawer.getByRole("button", { name: /confirm action/i }));

    await user.type(composer(page), "how many tables?{Enter}");

    expect(stream).toHaveBeenCalledTimes(2);
    expect(composer(page)).toHaveValue("how many tables?");
    const send = page.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription(/another chat is saving/i);
    expect(page.getByText(/another chat is saving/i)).toBeVisible();
    // The confirming surface queues as usual and shows no such note.
    expect(drawer.queryByText(/another chat is saving/i)).not.toBeInTheDocument();
  });
});
