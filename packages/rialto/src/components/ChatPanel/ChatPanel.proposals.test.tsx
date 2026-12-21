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
const PROPOSED = /proposed for your confirmation/i;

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
  await user.click(screen.getByRole("textbox", { name: /chat input/i }));
  await user.paste(text);
  await user.keyboard("{Enter}");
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
    await user.paste("Grace");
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
    await user.paste("Grace");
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
    await user.paste("Grace");
    await user.click(confirmButton());

    expect(guestInput()).toHaveValue("Grace");
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_SAVED);
    expect(screen.queryByRole("definition")).not.toBeInTheDocument();
  });

  it("says the card will not send again, and disables Confirm, when the server held the action (#11510)", async () => {
    stream
      .mockReturnValueOnce(lines(proposal("a1", "Ada")))
      .mockReturnValueOnce(lines({ ...REFUSED, wontResend: true }));
    renderPanel();
    const user = await say("book Ada");

    await user.click(confirmButton());

    expect(screen.getByRole("alert")).toHaveTextContent(NOT_SAVED);
    expect(screen.getByText(/this card won’t send it again/i)).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
  });

  it("keeps Confirm armed after an ordinary refusal", async () => {
    stream.mockReturnValueOnce(lines(proposal("a1", "Ada"))).mockReturnValueOnce(lines(REFUSED));
    renderPanel();
    const user = await say("book Ada");

    await user.click(confirmButton());

    expect(screen.queryByText(/won’t send it again/i)).not.toBeInTheDocument();
    expect(confirmButton()).toBeEnabled();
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

  it("never says a refused save changed nothing, on screen or to the model", async () => {
    stream
      .mockReturnValueOnce(lines({ type: "text", content: "Ready?" }, proposal("a1", "Ada")))
      .mockReturnValueOnce(lines(REFUSED))
      .mockReturnValueOnce(lines({ type: "text", content: "Ok." }));
    renderPanel();
    const user = await say("book Ada");
    await user.click(confirmButton());

    await say("next");

    expect(screen.queryByText(/nothing was changed/i)).not.toBeInTheDocument();
    expect(JSON.stringify(bodyOf(2).messages)).not.toMatch(/nothing was changed/i);
    expect(JSON.stringify(bodyOf(2).messages)).toMatch(/Guest: Ada\. Couldn’t confirm the save/);
  });

  it("never says a dropped save changed nothing", async () => {
    stream
      .mockReturnValueOnce(lines({ type: "text", content: "Ready?" }, proposal("a1", "Ada")))
      .mockImplementationOnce(failing)
      .mockReturnValueOnce(lines({ type: "text", content: "Ok." }));
    renderPanel();
    const user = await say("book Ada");
    await user.click(confirmButton());

    await say("next");

    expect(JSON.stringify(bodyOf(2).messages)).not.toMatch(/nothing was changed/i);
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
  });

  it("notes a cancel on the proposing reply, naming it, after a sibling saved", async () => {
    stream
      .mockReturnValueOnce(
        lines({ type: "text", content: "Both?" }, proposal("a1", "Ada"), proposal("a2", "Bob"))
      )
      .mockReturnValueOnce(lines(SAVED, { type: "text", content: "Booked Ada." }));
    renderPanel();
    const user = await say("book both");
    await user.click(screen.getAllByRole("button", { name: /confirm action/i })[0]!);

    await user.click(screen.getByRole("button", { name: /cancel action/i }));

    const note = screen.getByText(/nothing was changed/i);
    expect(note).toHaveTextContent("Guest: Bob.");
    expect(note.parentElement).toHaveTextContent("Both?");
    expect(note.parentElement).not.toHaveTextContent("Booked Ada.");
  });

  it("keeps the warning for a proposal-only turn, on screen and for the model", async () => {
    stream
      .mockReturnValueOnce(lines(proposal("a1", "Ada")))
      .mockImplementationOnce(failing)
      .mockReturnValueOnce(lines({ type: "text", content: "Ok." }));
    renderPanel();
    const user = await say("book Ada");
    await user.click(confirmButton());

    await say("next");

    expect(screen.getByText(NOT_SAVED).parentElement).toHaveTextContent(PROPOSED);
    const wire = bodyOf(2).messages as { role: string; content: string }[];
    expect(wire.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(wire[1]!.content).toMatch(PROPOSED);
    expect(wire[1]!.content).toMatch(NOT_SAVED);
  });

  it("notes a cancelled proposal-only sibling under the proposal, not the success", async () => {
    stream
      .mockReturnValueOnce(lines(proposal("a1", "Ada"), proposal("a2", "Ada")))
      .mockReturnValueOnce(lines(SAVED, { type: "text", content: "Booked Ada." }));
    renderPanel();
    const user = await say("book twice");
    await user.click(screen.getAllByRole("button", { name: /confirm action/i })[0]!);

    await user.click(screen.getByRole("button", { name: /cancel action/i }));

    const holder = screen.getByText(/nothing was changed/i).parentElement;
    expect(holder).toHaveTextContent(PROPOSED);
    expect(holder).not.toHaveTextContent("Booked Ada.");
  });

  it("keeps an attempted card through Retry", async () => {
    const bar = { type: "action_request", actionId: "b1", toolName: "seat", toolInput: {} };
    stream
      .mockReturnValueOnce(lines(proposal("a1", "Ada"), bar))
      .mockReturnValueOnce(lines(REFUSED))
      .mockImplementationOnce(failing)
      .mockReturnValueOnce(lines({ type: "text", content: "Ok." }));
    renderPanel();
    const user = await say("book and seat");
    const [cardConfirm] = screen.getAllByRole("button", { name: /confirm action/i });
    await user.click(cardConfirm!);
    const [, barConfirm] = screen.getAllByRole("button", { name: /confirm action/i });
    await user.click(barConfirm!);

    await user.click(screen.getByRole("button", { name: /try again/i }));

    expect(guestInput()).toHaveValue("Ada");
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
  });

  it("disables the confirm bar while a card's write is in flight", async () => {
    const bar = { type: "action_request", actionId: "b1", toolName: "seat", toolInput: {} };
    stream.mockReturnValueOnce(lines(proposal("a1", "Ada"), bar)).mockImplementationOnce(() => ({
      [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }),
    }));
    renderPanel();
    const user = await say("book and seat");
    const [cardConfirm, barConfirm] = screen.getAllByRole("button", { name: /confirm action/i });

    await user.click(cardConfirm!);
    expect(barConfirm).toBeDisabled();
    await user.click(barConfirm!);

    expect(stream).toHaveBeenCalledTimes(2);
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
