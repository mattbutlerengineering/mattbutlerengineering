import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect } from "vitest";
import { ChatPanel } from "@mattbutlerengineering/rialto";
import { loadRecording, scriptedChatStream } from "./harness.js";

/** Component specs over the shared scripted-stream fixture (#11915). One spec per case. */

async function ask(...names: string[]) {
  const { stream, requests } = scriptedChatStream(names.map(loadRecording));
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
  await user.type(screen.getByRole("textbox", { name: /chat input/i }), "how is tonight?{Enter}");
  return { user, requests };
}

describe("chat scripted stream", () => {
  it("streams text deltas into one reply", async () => {
    await ask("streaming-text");
    expect(await screen.findByText("Tonight you have 42 covers booked.")).toBeInTheDocument();
  });

  it("renders a form-fill tool result as a read-only card", async () => {
    await ask("form-fill-result");
    const card = await screen.findByRole("region", { name: "Tonight's changes" });
    expect(within(card).getByText("Ines Alvarez")).toBeInTheDocument();
    expect(within(card).queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("Here is what changed.")).toBeInTheDocument();
  });

  it("shows an approval request as a confirm bar", async () => {
    await ask("approval-request");
    expect(await screen.findByRole("button", { name: /confirm action/i })).toBeInTheDocument();
    expect(screen.getByText("I can close the patio.")).toBeInTheDocument();
  });

  it("keeps the reply after a failed tool and shows no stuck tool status", async () => {
    await ask("tool-error");
    expect(await screen.findByText("That did not go through.")).toBeInTheDocument();
    // The panel keeps one status region; after a reply it says so, never a running tool.
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Reply ready"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an error with Try again when the network drops mid-stream", async () => {
    await ask("network-drop");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("network connection lost");
    expect(within(alert).getByRole("button", { name: /try again/i })).toBeEnabled();
  });

  it("retries the dropped request and shows the reply", async () => {
    const { user, requests } = await ask("network-drop", "streaming-text");
    await user.click(await screen.findByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Tonight you have 42 covers booked.")).toBeInTheDocument();
    expect(requests).toHaveLength(2);
    expect(requests[1]?.body).toMatchObject({ messages: [{ role: "user" }] });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders exactly the fields a tool result changed, with their labels and values", async () => {
    await ask("form-fill-result");
    const card = await screen.findByRole("region", { name: "Tonight's changes" });
    expect(within(card).getByText("Guest")).toBeInTheDocument();
    expect(within(card).getByText("Ines Alvarez")).toBeInTheDocument();
    expect(within(card).getByText("Party size")).toBeInTheDocument();
    expect(within(card).getByText("4")).toBeInTheDocument();
    expect(within(card).queryAllByText(/^(Guest|Party size)$/)).toHaveLength(2);
  });

  it("shows the refusal copy, not the server reason, when an action is refused", async () => {
    await ask("refused-action");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Cancel reservation: chat is not allowed to do this. Do it yourself outside chat."
    );
    expect(alert).not.toHaveTextContent("cancel_reservation");
    expect(alert).not.toHaveTextContent("internal policy detail");
    expect(screen.queryByRole("button", { name: /confirm action/i })).not.toBeInTheDocument();
  });
});
