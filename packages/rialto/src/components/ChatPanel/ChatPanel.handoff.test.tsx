import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, it, expect, vi } from "vitest";
import { ChatPanel } from "./ChatPanel";
import type { HandoffDraft } from "./types.js";

const DRAFT: HandoffDraft = {
  reason: "Guest wants a refund on a deposit",
  summary: "Avery asked to cancel Friday and get the deposit back.",
  suggestedNextStep: "Call Avery and offer a credit.",
  manager: "Sam",
  transcriptHref: "/chats/c1",
};

function panel(onHandoff: (req: HandoffDraft) => Promise<void>, send = vi.fn()) {
  const stream = async function* (...args: unknown[]) {
    send(...args);
    yield { type: "text", text: "ok" };
  };
  const { container } = render(
    <ChatPanel
      standalone
      onClose={() => {}}
      api="/api/gen/agent"
      stream={stream as never}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
      onHandoff={onHandoff}
      handoffDraft={DRAFT}
    />
  );
  return { send, container };
}

const composer = () => screen.getByRole("textbox", { name: /chat input/i });

describe("ChatPanel handoff (#12053)", () => {
  it("shows reason, summary and next step before anything is sent", async () => {
    const onHandoff = vi.fn().mockResolvedValue(undefined);
    const { container } = panel(onHandoff);
    await userEvent.click(screen.getByRole("button", { name: "Hand off to manager" }));
    expect(screen.getByText(DRAFT.reason)).toBeInTheDocument();
    expect(screen.getByText(DRAFT.summary)).toBeInTheDocument();
    expect(screen.getByText(DRAFT.suggestedNextStep)).toBeInTheDocument();
    expect(onHandoff).not.toHaveBeenCalled();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("calls onHandoff once on confirm, then blocks the composer and shows the waiting state", async () => {
    const onHandoff = vi.fn().mockResolvedValue(undefined);
    const { send, container } = panel(onHandoff);
    await userEvent.click(screen.getByRole("button", { name: "Hand off to manager" }));
    await userEvent.click(screen.getByRole("button", { name: "Hand off" }));
    expect(onHandoff).toHaveBeenCalledTimes(1);
    expect(onHandoff).toHaveBeenCalledWith({
      reason: DRAFT.reason,
      summary: DRAFT.summary,
      suggestedNextStep: DRAFT.suggestedNextStep,
    });
    expect(await screen.findByText("Waiting for Sam")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View transcript" })).toHaveAttribute(
      "href",
      "/chats/c1"
    );
    expect(composer()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("keeps the composer enabled and says what to do when the handoff fails", async () => {
    const onHandoff = vi.fn().mockRejectedValue(new Error("offline"));
    const { container } = panel(onHandoff);
    await userEvent.click(screen.getByRole("button", { name: "Hand off to manager" }));
    await userEvent.click(screen.getByRole("button", { name: "Hand off" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/did not go through/i);
    expect(composer()).toBeEnabled();
    expect(screen.queryByText("Waiting for Sam")).not.toBeInTheDocument();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("cancel closes the confirm step without calling onHandoff", async () => {
    const onHandoff = vi.fn().mockResolvedValue(undefined);
    panel(onHandoff);
    await userEvent.click(screen.getByRole("button", { name: "Hand off to manager" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText(DRAFT.summary)).not.toBeInTheDocument();
    expect(onHandoff).not.toHaveBeenCalled();
  });

  it("New chat after a handoff re-enables the composer and clears the handoff card", async () => {
    const onHandoff = vi.fn().mockResolvedValue(undefined);
    const stream = async function* () {
      yield { type: "text", content: "ok" };
    };
    render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream as never}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
        onHandoff={onHandoff}
        handoffDraft={DRAFT}
        storageKey="chat-1"
      />
    );
    await userEvent.type(composer(), "hi{Enter}");
    await screen.findByText("ok");
    await userEvent.click(screen.getByRole("button", { name: "Hand off to manager" }));
    await userEvent.click(screen.getByRole("button", { name: "Hand off" }));
    expect(await screen.findByText("Waiting for Sam")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "New chat" }));

    expect(screen.queryByText("Waiting for Sam")).not.toBeInTheDocument();
    expect(composer()).toBeEnabled();
    await userEvent.type(composer(), "hello again");
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("a handoff that resolves after New chat does not re-disable the composer", async () => {
    let resolveHandoff: () => void = () => {};
    const onHandoff = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveHandoff = resolve;
        })
    );
    const stream = async function* () {
      yield { type: "text", content: "ok" };
    };
    render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={stream as never}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
        onHandoff={onHandoff}
        handoffDraft={DRAFT}
        storageKey="chat-1"
      />
    );
    await userEvent.type(composer(), "hi{Enter}");
    await screen.findByText("ok");
    await userEvent.click(screen.getByRole("button", { name: "Hand off to manager" }));
    await userEvent.click(screen.getByRole("button", { name: "Hand off" }));
    expect(onHandoff).toHaveBeenCalledTimes(1);

    // The user bails out of the handoff while onHandoff is still pending.
    await userEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(composer()).toBeEnabled();

    await act(async () => {
      resolveHandoff();
      await Promise.resolve();
    });

    expect(screen.queryByText("Waiting for Sam")).not.toBeInTheDocument();
    expect(composer()).toBeEnabled();
  });

  it("offers no handoff action without onHandoff and a draft", () => {
    render(
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/gen/agent"
        stream={async function* () {}}
        domainContext={{ schemas: [] }}
        getAccessToken={() => "token"}
      />
    );
    expect(screen.queryByRole("button", { name: "Hand off to manager" })).not.toBeInTheDocument();
  });
});
