import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ChatPanel } from "./ChatPanel";
import type { ChatStreamFn } from "./useChatStream.js";

const stream = vi.fn<ChatStreamFn>();

function lines(...items: unknown[]): AsyncIterable<unknown> {
  return (async function* () {
    yield* items;
  })();
}

function Host() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open chat</button>
      <button>Next control</button>
      <ChatPanel
        open={open}
        onClose={() => setOpen(false)}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
      />
    </>
  );
}

const input = () => screen.getByRole("textbox", { name: /chat input/i });
const opener = () => screen.getByRole("button", { name: "Open chat" });

async function fill(user: ReturnType<typeof userEvent.setup>, el: HTMLElement, value: string) {
  await user.click(el);
  await user.paste(value);
}

async function sendText(user: ReturnType<typeof userEvent.setup>, el: HTMLElement, value: string) {
  await fill(user, el, value);
  await user.keyboard("{Enter}");
}

async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(opener());
  await screen.findByRole("dialog");
}

async function closePanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
}

describe("ChatPanel open prop", () => {
  beforeEach(() => {
    stream.mockReset();
  });

  it("renders no dialog and no scroll lock while closed", () => {
    render(<Host />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("");
  });

  it("releases the scroll lock and the focus trap on close", async () => {
    const user = userEvent.setup();
    render(<Host />);
    await openPanel(user);
    expect(document.body.style.overflow).toBe("hidden");

    await closePanel(user);

    expect(document.body.style.overflow).toBe("");
    await waitFor(() => expect(opener()).toHaveFocus());
    await user.tab();
    expect(screen.getByRole("button", { name: "Next control" })).toHaveFocus();
  });

  it("keeps messages and the unsent draft across close and reopen", async () => {
    stream.mockReturnValueOnce(lines({ type: "text", content: "Table 4 is free." }));
    const user = userEvent.setup();
    render(<Host />);
    await openPanel(user);
    await sendText(user, input(), "any tables?");
    await screen.findByText("Table 4 is free.");
    await fill(user, input(), "book it for");

    await closePanel(user);
    await openPanel(user);

    expect(screen.getByText("any tables?")).toBeInTheDocument();
    expect(screen.getByText("Table 4 is free.")).toBeInTheDocument();
    expect(input()).toHaveValue("book it for");
  });

  it("keeps edits to a proposed write across close and reopen", async () => {
    stream.mockReturnValueOnce(
      lines({
        type: "action_request",
        actionId: "a1",
        toolName: "create_reservation",
        toolInput: { guestName: "Ada" },
        fields: [{ field: "guestName", kind: "text", label: "Guest", value: "Ada" }],
      })
    );
    const user = userEvent.setup();
    render(<Host />);
    await openPanel(user);
    await sendText(user, input(), "book Ada");
    const guest = await screen.findByRole("textbox", { name: "Guest" });
    await user.clear(guest);
    await user.paste("Grace");

    await closePanel(user);
    await openPanel(user);

    expect(screen.getByRole("textbox", { name: "Guest" })).toHaveValue("Grace");
  });

  it("keeps uncommitted tag text in a proposed write across close and reopen", async () => {
    stream.mockReturnValueOnce(
      lines({
        type: "action_request",
        actionId: "a1",
        toolName: "update_guest",
        toolInput: { notes: ["vegan"] },
        fields: [{ field: "notes", kind: "tags", label: "Dietary notes", value: ["vegan"] }],
      })
    );
    const user = userEvent.setup();
    render(<Host />);
    await openPanel(user);
    await sendText(user, input(), "update Ada");
    const tags = await screen.findByRole("textbox", { name: "Dietary notes" });
    await fill(user, tags, "nut al");

    await closePanel(user);
    await openPanel(user);

    expect(screen.getByRole("textbox", { name: "Dietary notes" })).toHaveValue("nut al");
  });
});
