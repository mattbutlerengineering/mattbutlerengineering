import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { ChatPanel } from "./ChatPanel";
import type { ChatStreamFn } from "./useChatStream.js";

const proposal = {
  type: "action_request",
  actionId: "a1",
  toolName: "create_reservation",
  toolInput: {},
  fields: [
    { field: "guestName", kind: "text", label: "Guest", value: "Ines Alvarez" },
    { field: "date", kind: "date", label: "Date", value: "2026-12-12" },
    { field: "start", kind: "time", label: "Start", value: "19:00" },
    { field: "partySize", kind: "partySize", label: "Party size", value: 4 },
  ],
};

describe("ChatPanel cancelled-proposal note (#11445)", () => {
  it("shows dates and times as the card did, and still sends the model the raw values", async () => {
    const stream = vi.fn<ChatStreamFn>(async function* () {
      yield proposal;
    });
    const user = userEvent.setup();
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
    const input = screen.getByRole("textbox", { name: /chat input/i });
    await user.type(input, "Book Ines{Enter}");
    await user.click(await screen.findByRole("button", { name: "Cancel action" }));

    expect(screen.getByText(/Cancelled\. Nothing was changed\./).textContent).toBe(
      "Guest: Ines Alvarez, Date: Dec 12, 2026, Start: 7:00 PM, Party size: 4. " +
        "Cancelled. Nothing was changed."
    );

    await user.type(input, "Thanks{Enter}");
    const sent = stream.mock.calls.at(-1)![0].body as { messages: { content: string }[] };
    expect(sent.messages[1]?.content).toContain("Date: 2026-12-12, Start: 19:00");
  });
});
