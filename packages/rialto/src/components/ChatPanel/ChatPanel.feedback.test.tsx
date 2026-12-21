import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, it, expect, vi, afterEach } from "vitest";
import { ChatPanel, type ChatPanelProps } from "./ChatPanel";
import type { ChatStreamFn } from "./useChatStream.js";

const TRACE = "0af7651916cd43dd8448eb211c80319c";

const traced: ChatStreamFn = async function* () {
  yield { type: "trace", traceId: TRACE };
  yield { type: "text", content: "Four covers at seven." };
};

function renderPanel(props: Partial<ChatPanelProps> = {}) {
  const onFeedback = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <ChatPanel
      standalone
      onClose={() => {}}
      api="/api/gen/agent"
      stream={traced}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
      onFeedback={onFeedback}
      {...props}
    />
  );
  return { ...view, onFeedback };
}

async function ask() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("textbox", { name: /chat input/i }));
  await user.paste("Tonight?");
  await user.keyboard("{Enter}");
  await screen.findByText("Four covers at seven.");
  return user;
}

const good = () => screen.getByRole("button", { name: "Good answer" });
const bad = () => screen.getByRole("button", { name: "Bad answer" });
const commentBox = () => screen.queryByRole("textbox", { name: /what went wrong/i });

afterEach(() => sessionStorage.clear());

/** The "Comment sent" notice: a status region, but not the panel's own announcement region. */
const sentNotice = () => screen.queryByText("Comment sent")?.closest('[role="status"]') ?? null;

describe("ChatPanel reply rating (#11650)", () => {
  it("rates a settled reply by its trace id and shows the choice", async () => {
    const { onFeedback } = renderPanel();
    const user = await ask();
    const group = screen.getByRole("group", { name: "Rate this answer" });
    expect(within(group).getAllByRole("button")).toHaveLength(2);
    expect(good()).toHaveAttribute("aria-pressed", "false");

    await user.click(good());

    expect(onFeedback).toHaveBeenCalledWith({ traceId: TRACE, rating: "up" });
    expect(good()).toHaveAttribute("aria-pressed", "true");
    expect(commentBox()).not.toBeInTheDocument();
  });

  it("sends one vote however often the same thumb is clicked, and a changed vote again", async () => {
    const { onFeedback } = renderPanel();
    const user = await ask();

    await user.click(good());
    await user.click(good());
    expect(onFeedback).toHaveBeenCalledTimes(1);

    await user.click(bad());
    await waitFor(() => expect(onFeedback).toHaveBeenCalledTimes(2));
    expect(onFeedback).toHaveBeenLastCalledWith({ traceId: TRACE, rating: "down" });
    expect(good()).toHaveAttribute("aria-pressed", "false");
    expect(bad()).toHaveAttribute("aria-pressed", "true");
  });

  it("takes an optional comment on thumbs down, then returns to the composer", async () => {
    const { onFeedback } = renderPanel();
    const user = await ask();
    await user.click(bad());

    const send = screen.getByRole("button", { name: "Send comment" });
    expect(send).toBeDisabled();
    await user.click(commentBox()!);
    await user.paste("  Wrong date. ");
    await user.click(send);

    await waitFor(() =>
      expect(onFeedback).toHaveBeenLastCalledWith({
        traceId: TRACE,
        rating: "down",
        comment: "Wrong date.",
      })
    );
    expect(commentBox()).not.toBeInTheDocument();
    expect(sentNotice()).toHaveTextContent("Comment sent");
    expect(screen.getByRole("textbox", { name: /chat input/i })).toHaveFocus();
  });

  it("holds a changed vote until the one before it has landed", async () => {
    let land: () => void = () => {};
    const onFeedback = vi
      .fn()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (land = resolve)))
      .mockResolvedValue(undefined);
    renderPanel({ onFeedback });
    const user = await ask();

    await user.click(bad());
    await user.click(good());
    expect(onFeedback).toHaveBeenCalledTimes(1);

    land();
    await waitFor(() => expect(onFeedback).toHaveBeenCalledTimes(2));
  });

  it("says when a vote was not saved and sends it again on the next click", async () => {
    const onFeedback = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue(undefined);
    renderPanel({ onFeedback });
    const user = await ask();

    await user.click(good());
    expect(await screen.findByRole("alert")).toHaveTextContent("Your rating was not saved");

    await user.click(good());
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(onFeedback).toHaveBeenCalledTimes(2);
  });

  it("drops the failure notice once a later vote lands", async () => {
    let fail: () => void = () => {};
    const onFeedback = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise<void>((_resolve, reject) => (fail = () => reject(new Error("down"))))
      )
      .mockResolvedValue(undefined);
    renderPanel({ onFeedback });
    const user = await ask();
    await user.click(bad());
    await user.click(good());

    fail();

    await waitFor(() => expect(onFeedback).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("keeps the box closed when the comment lands after the vote before it failed", async () => {
    let fail: () => void = () => {};
    let land: () => void = () => {};
    const onFeedback = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise<void>((_resolve, reject) => (fail = () => reject(new Error("down"))))
      )
      .mockImplementationOnce(() => new Promise<void>((resolve) => (land = resolve)));
    renderPanel({ onFeedback });
    const user = await ask();
    await user.click(bad());
    await user.click(commentBox()!);
    await user.paste("Wrong date.");
    await user.click(screen.getByRole("button", { name: "Send comment" }));

    fail();
    await waitFor(() => expect(onFeedback).toHaveBeenCalledTimes(2));
    land();

    await waitFor(() => expect(sentNotice()).toHaveTextContent("Comment sent"));
    expect(commentBox()).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not report a comment as sent once a thumbs up has replaced it", async () => {
    let land: () => void = () => {};
    const onFeedback = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => new Promise<void>((resolve) => (land = resolve)))
      .mockResolvedValue(undefined);
    renderPanel({ onFeedback });
    const user = await ask();
    await user.click(bad());
    await user.click(commentBox()!);
    await user.paste("Wrong date.");
    await user.click(screen.getByRole("button", { name: "Send comment" }));
    await user.click(good());

    land();

    await waitFor(() => expect(onFeedback).toHaveBeenCalledTimes(3));
    expect(sentNotice()).not.toBeInTheDocument();
  });

  it("shows no control while the reply is still streaming", async () => {
    let finish: () => void = () => {};
    const stream: ChatStreamFn = async function* () {
      yield { type: "trace", traceId: TRACE };
      yield { type: "text", content: "Four covers at seven." };
      await new Promise<void>((resolve) => (finish = resolve));
    };
    renderPanel({ stream });
    await ask();
    expect(screen.queryByRole("button", { name: "Good answer" })).not.toBeInTheDocument();

    finish();
    expect(await screen.findByRole("button", { name: "Good answer" })).toBeInTheDocument();
  });

  it("shows no control on a reply without a trace id", async () => {
    renderPanel({
      async *stream() {
        yield { type: "text", content: "Four covers at seven." };
      },
    });
    await ask();
    expect(screen.queryByRole("button", { name: "Good answer" })).not.toBeInTheDocument();
  });

  it("shows no control when the host takes no feedback", async () => {
    renderPanel({ onFeedback: undefined });
    await ask();
    expect(screen.queryByRole("button", { name: "Good answer" })).not.toBeInTheDocument();
  });

  it("keeps the choice when the drawer is closed and reopened", async () => {
    const props = {
      standalone: false,
      onClose: () => {},
      api: "/api/gen/agent",
      stream: traced,
      domainContext: { schemas: [] },
      getAccessToken: () => "token",
      onFeedback: vi.fn().mockResolvedValue(undefined),
    };
    const { rerender } = render(<ChatPanel {...props} open />);
    const user = await ask();
    await user.click(good());

    rerender(<ChatPanel {...props} open={false} />);
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Chat" })).not.toBeInTheDocument()
    );
    rerender(<ChatPanel {...props} open />);

    expect(good()).toHaveAttribute("aria-pressed", "true");
  });

  it("has no accessibility violations with the comment box open", async () => {
    const { container } = renderPanel();
    const user = await ask();
    await user.click(bad());

    const results = await axe(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
