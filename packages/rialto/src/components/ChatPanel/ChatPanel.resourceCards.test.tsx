import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { ChatPanel } from "./ChatPanel";
import type { ChatStreamFn, PendingAction } from "./useChatStream.js";

const CARD = {
  type: "resource_card",
  cardId: "call-1",
  toolName: "list_tonight_changes",
  title: "Tonight's changes",
  fields: [
    { field: "change-0", kind: "text", label: "Close early", value: "9:30 PM, Dinner" },
    { field: "undoable", kind: "text", label: "Can undo", value: "Closed early at 9:30 PM" },
  ],
};

function lines(...items: unknown[]): AsyncIterable<unknown> {
  return (async function* () {
    yield* items;
  })();
}

async function ask(
  items: unknown[],
  resourceIcon?: (action: PendingAction) => React.ReactNode
): Promise<void> {
  const stream = vi.fn<ChatStreamFn>(() => lines(...items));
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
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: /chat input/i }), "what changed?{Enter}");
}

describe("ChatPanel read-mode resource cards", () => {
  it("renders a resource_card event as a read-only card with the resource sticker", async () => {
    const icon = vi.fn(() => <svg data-testid="sticker" />);
    await ask([{ type: "text", content: "Here is tonight." }, CARD], icon);

    const card = await screen.findByRole("region", { name: "Tonight's changes" });
    expect(within(card).getByText("Close early")).toBeInTheDocument();
    expect(within(card).getByText("Closed early at 9:30 PM")).toBeInTheDocument();
    expect(within(card).getByTestId("sticker")).toBeInTheDocument();
    expect(icon).toHaveBeenCalledWith(
      expect.objectContaining({ actionId: "call-1", toolName: "list_tonight_changes" })
    );
    expect(screen.getByText("Here is tonight.")).toBeInTheDocument();
  });

  it("is not a proposal: no inputs, Confirm or Cancel", async () => {
    await ask([CARD]);
    const card = await screen.findByRole("region", { name: "Tonight's changes" });
    expect(within(card).queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /confirm action/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /cancel/i })).not.toBeInTheDocument();
  });

  it("ignores a malformed resource_card (no fields array)", async () => {
    await ask([
      { type: "text", content: "Hi" },
      { ...CARD, fields: undefined },
    ]);
    expect(await screen.findByText("Hi")).toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it.each([
    ["a null field", [null]],
    ["a non-object field", ["text"]],
    ["a field missing kind", [{ field: "a", label: "A" }]],
    ["a field missing label", [{ field: "a", kind: "text" }]],
    ["a field missing its key", [{ kind: "text", label: "A" }]],
  ])("ignores a resource_card with %s without crashing", async (_name, fields) => {
    await ask([
      { type: "text", content: "Hi" },
      { ...CARD, fields },
    ]);
    expect(await screen.findByText("Hi")).toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("fits a 375px width through the shared card surface (CSS source; jsdom has no layout)", () => {
    const css = readFileSync(join(__dirname, "ResourceCards.module.css"), "utf8");
    expect(css).toMatch(/overflow-wrap: anywhere/);
    expect(css).not.toMatch(/(^|\s)(min-)?(width|inline-size): [1-9]\d*px/m);
  });

  it("renders a shape-matched tool skeleton while a read tool runs", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stream = vi.fn<ChatStreamFn>(() =>
      (async function* () {
        yield { type: "tool_status", tool: "list_today_reservations", status: "running" };
        await gate;
        yield CARD;
      })()
    );
    render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
        toolSkeleton={(name) =>
          name === "list_today_reservations" ? (
            <div data-testid="custom-res-skeleton">Loading reservations</div>
          ) : undefined
        }
      />
    );
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: /chat input/i }), "tonight?{Enter}");
    expect(await screen.findByTestId("custom-res-skeleton")).toBeInTheDocument();
    release();
    expect(await screen.findByRole("region", { name: "Tonight's changes" })).toBeInTheDocument();
    expect(screen.queryByTestId("custom-res-skeleton")).toBeNull();
  });

  it("falls back to the default card skeleton for read tools when toolSkeleton is omitted", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stream = vi.fn<ChatStreamFn>(() =>
      (async function* () {
        yield { type: "tool_status", tool: "get_table_status", status: "running" };
        await gate;
        yield { type: "text", content: "All set." };
      })()
    );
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
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: /chat input/i }), "tables?{Enter}");
    expect(await screen.findByTestId("tool-skeleton")).toBeInTheDocument();
    release();
    expect(await screen.findByText("All set.")).toBeInTheDocument();
    expect(screen.queryByTestId("tool-skeleton")).toBeNull();
  });

  it("calls onHighlightRecord when hovering a ResourceCard with a resolved recordRef", async () => {
    const onHighlight = vi.fn();
    const stream = vi.fn<ChatStreamFn>(() => lines(CARD));
    render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
        resolveRecordRef={({ toolName }) =>
          toolName === "list_tonight_changes" ? { kind: "reservation", id: "res-1" } : undefined
        }
        onHighlightRecord={onHighlight}
      />
    );
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: /chat input/i }), "what changed?{Enter}");
    const card = await screen.findByRole("region", { name: "Tonight's changes" });
    await user.hover(card);
    expect(onHighlight).toHaveBeenLastCalledWith({ kind: "reservation", id: "res-1" });
    await user.unhover(card);
    expect(onHighlight).toHaveBeenLastCalledWith(null);
  });
});
