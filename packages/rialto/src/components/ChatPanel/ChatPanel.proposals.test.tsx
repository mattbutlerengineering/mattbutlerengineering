import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ChatPanel } from "./ChatPanel";
import type { ChatStreamFn, PendingAction } from "./useChatStream.js";

const stream = vi.fn<ChatStreamFn>();

function lines(...items: unknown[]): AsyncIterable<unknown> {
  return (async function* () {
    yield* items;
  })();
}

function failing(): AsyncIterable<unknown> {
  return {
    [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("offline")) }),
  };
}

function proposal(actionId: string, guest: string, extra: Record<string, unknown> = {}) {
  return {
    type: "action_request",
    actionId,
    toolName: "create_reservation",
    toolInput: { guestName: guest, venueHint: "keep" },
    fields: [{ field: "guestName", kind: "text", label: "Guest", value: guest }],
    ...extra,
  };
}

const SAVED = { type: "tool_status", tool: "create_reservation", status: "complete" };
const REFUSED = { ...SAVED, failed: true };
const NOT_SAVED = /couldn’t confirm the save/i;

function renderPanel(resourceIcon?: (action: PendingAction) => React.ReactNode) {
  render(
    <ChatPanel
      standalone
      onClose={() => {}}
      api="/api/gen/agent"
      stream={stream}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
      resourceIcon={resourceIcon}
    />
  );
}

async function say(text: string) {
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: /chat input/i }), `${text}{Enter}`);
  return user;
}

const confirmButton = () => screen.getByRole("button", { name: /confirm action/i });
const guestInput = () => screen.getByRole("textbox", { name: "Guest" });
const bodyOf = (call: number) => stream.mock.calls[call]![0].body as Record<string, unknown>;

describe("ChatPanel proposals", () => {
  beforeEach(() => {
    stream.mockReset();
  });

  it("sends edited values as actionConfirm.toolInput", async () => {
    stream.mockReturnValueOnce(lines(proposal("a1", "Ada"))).mockReturnValueOnce(lines(SAVED));
    renderPanel();
    const user = await say("book Ada");

    await user.clear(guestInput());
    await user.type(guestInput(), "Grace");
    await user.click(confirmButton());

    expect(bodyOf(1).actionConfirm).toEqual({
      actionId: "a1",
      toolName: "create_reservation",
      toolInput: { guestName: "Grace", venueHint: "keep" },
    });
  });

  it("shows a read-only ResourceCard with the sticker after the save", async () => {
    stream.mockReturnValueOnce(lines(proposal("a1", "Ada"))).mockReturnValueOnce(lines(SAVED));
    renderPanel((action) => <span data-testid="sticker">{action.toolName}</span>);
    const user = await say("book Ada");
    expect(screen.getByTestId("sticker")).toBeInTheDocument();

    await user.clear(guestInput());
    await user.type(guestInput(), "Grace");
    await user.click(confirmButton());

    const card = screen.getByRole("region", { name: "Create reservation" });
    expect(within(card).getByRole("definition")).toHaveTextContent("Grace");
    expect(within(card).getByTestId("sticker")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Guest" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /confirm action/i })).not.toBeInTheDocument();
  });

  it("keeps the proposal and the edits when the save is refused", async () => {
    stream.mockReturnValueOnce(lines(proposal("a1", "Ada"))).mockReturnValueOnce(lines(REFUSED));
    renderPanel();
    const user = await say("book Ada");

    await user.clear(guestInput());
    await user.type(guestInput(), "Grace");
    await user.click(confirmButton());

    expect(guestInput()).toHaveValue("Grace");
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_SAVED);
    expect(screen.queryByRole("definition")).not.toBeInTheDocument();
  });

  it("re-arms Confirm after an identical failure repeats", async () => {
    stream
      .mockReturnValueOnce(lines(proposal("a1", "Ada")))
      .mockImplementationOnce(failing)
      .mockImplementationOnce(failing)
      .mockImplementationOnce(failing);
    renderPanel();
    const user = await say("book Ada");

    await user.click(confirmButton());
    await user.click(confirmButton());
    await user.click(confirmButton());

    expect(stream).toHaveBeenCalledTimes(4);
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_SAVED);
    expect(screen.queryByRole("button", { name: /try again/i })).not.toBeInTheDocument();
  });

  it("treats a reply that never ran the tool as not saved", async () => {
    stream
      .mockReturnValueOnce(lines(proposal("a1", "Ada")))
      .mockReturnValueOnce(lines({ type: "text", content: "Hmm." }));
    renderPanel();
    const user = await say("book Ada");

    await user.click(confirmButton());

    expect(screen.getByRole("alert")).toHaveTextContent(NOT_SAVED);
    expect(guestInput()).toHaveValue("Ada");
  });

  it("shows field errors on the card when the server re-asks", async () => {
    const reask = proposal("a2", "x", {
      fields: [
        { field: "guestName", kind: "text", label: "Guest", value: "x", error: "Too short" },
      ],
    });
    stream
      .mockReturnValueOnce(lines(proposal("a1", "Ada")))
      .mockReturnValueOnce(lines(reask, REFUSED));
    renderPanel();
    const user = await say("book Ada");

    await user.click(confirmButton());

    expect(screen.getAllByRole("textbox", { name: "Guest" })).toHaveLength(1);
    expect(guestInput()).toHaveValue("x");
    expect(screen.getByText("Too short")).toBeInTheDocument();
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
  });

  it("does not write a pending proposal when a new message is sent", async () => {
    stream
      .mockReturnValueOnce(lines({ type: "text", content: "Ready?" }, proposal("a1", "Ada")))
      .mockReturnValueOnce(lines({ type: "text", content: "Ok." }));
    renderPanel();
    await say("book Ada");

    await say("never mind");

    expect(bodyOf(1)).not.toHaveProperty("actionConfirm");
    expect(screen.queryByRole("textbox", { name: "Guest" })).not.toBeInTheDocument();
    expect(screen.getByText(/nothing was changed/i)).toBeInTheDocument();
  });

  it("keeps two proposals in one reply independent", async () => {
    stream
      .mockReturnValueOnce(lines(proposal("a1", "Ada"), proposal("a2", "Bob")))
      .mockReturnValueOnce(lines(SAVED));
    renderPanel();
    const user = await say("book both");
    const [first, second] = screen.getAllByRole("textbox", { name: "Guest" });

    await user.type(first!, "!");
    expect(second).toHaveValue("Bob");
    await user.click(screen.getAllByRole("button", { name: /confirm action/i })[0]!);

    expect(bodyOf(1).actionConfirm).toMatchObject({
      actionId: "a1",
      toolInput: { guestName: "Ada!" },
    });
    expect(guestInput()).toHaveValue("Bob");
    expect(screen.getByRole("definition")).toHaveTextContent("Ada!");
  });

  it("cancels only the proposal whose Cancel was clicked", async () => {
    stream.mockReturnValueOnce(lines(proposal("a1", "Ada"), proposal("a2", "Bob")));
    renderPanel();
    const user = await say("book both");

    await user.click(screen.getAllByRole("button", { name: /cancel action/i })[0]!);

    expect(guestInput()).toHaveValue("Bob");
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it("keeps the text confirm bar for a tool without fields", async () => {
    stream.mockReturnValueOnce(
      lines({ type: "action_request", actionId: "b1", toolName: "seat", toolInput: { table: "3" } })
    );
    renderPanel();
    await say("seat them");

    expect(screen.getByRole("alert")).toHaveTextContent("table: 3");
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
});
