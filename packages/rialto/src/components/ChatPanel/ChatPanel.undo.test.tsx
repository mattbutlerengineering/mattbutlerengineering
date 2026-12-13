import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ChatPanel, type ChatPanelProps } from "./ChatPanel";
import type { ChatStreamFn } from "./useChatStream.js";

const stream = vi.fn<ChatStreamFn>();

function lines(...items: unknown[]): AsyncIterable<unknown> {
  return (async function* () {
    yield* items;
  })();
}

const PROPOSAL = {
  type: "action_request",
  actionId: "a1",
  toolName: "create_reservation",
  toolInput: { guestName: "Ada" },
  fields: [{ field: "guestName", kind: "text", label: "Guest", value: "Ada" }],
};

const saved = (extra: Record<string, unknown> = {}) => ({
  type: "tool_status",
  tool: "create_reservation",
  status: "complete",
  ...extra,
});

const inAMinute = () => new Date(Date.now() + 60_000).toISOString();

async function saveOne(
  report: Record<string, unknown>,
  props: Partial<ChatPanelProps> = {}
): Promise<void> {
  stream.mockReturnValueOnce(lines(PROPOSAL)).mockReturnValueOnce(lines(report));
  render(
    <ChatPanel
      standalone
      onClose={() => {}}
      api="/api/gen/agent"
      stream={stream}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
      {...props}
    />
  );
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: /chat input/i }), "book Ada{Enter}");
  await user.click(screen.getByRole("button", { name: /confirm action/i }));
}

describe("ChatPanel undo (#12020)", () => {
  beforeEach(() => {
    stream.mockReset();
  });

  it("offers Undo with its window when the host can undo and the save says it is undoable", async () => {
    const onUndo = vi.fn(async () => {});
    await saveOne(saved({ undoableUntil: inAMinute() }), { onUndo });
    expect(await screen.findByText("Agent saved Create reservation")).toBeInTheDocument();
    expect(screen.getByText(/^Undo until /)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledWith("a1");
  });

  it("shows no Undo and no promise of one without onUndo", async () => {
    await saveOne(saved({ undoableUntil: inAMinute() }));
    await screen.findByText("Guest");
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    expect(screen.queryByText(/undo/i)).not.toBeInTheDocument();
  });

  it("shows no Undo when the save does not say it is undoable", async () => {
    await saveOne(saved(), { onUndo: async () => {} });
    await screen.findByText("Guest");
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    expect(screen.queryByText(/undo/i)).not.toBeInTheDocument();
  });

  it("shows no Undo when the window has already passed", async () => {
    await saveOne(saved({ undoableUntil: new Date(Date.now() - 1000).toISOString() }), {
      onUndo: async () => {},
    });
    await screen.findByText("Guest");
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });
});
