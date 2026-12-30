import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChatPanel } from "./ChatPanel.js";
import type { ChatStreamFn } from "./useChatStream.js";

const BASE = {
  standalone: true,
  onClose: () => {},
  api: "/api/gen/agent",
  domainContext: { schemas: [] },
  getAccessToken: () => "tok",
};

describe("ChatPanel enhancements (#13632)", () => {
  it("toggles ChatHistory from the header while keeping strictly one live region", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onNew = vi.fn();
    const onDelete = vi.fn();
    const stream: ChatStreamFn = async function* () {};

    render(
      <ChatPanel
        {...BASE}
        stream={stream}
        history={{
          conversations: [
            { id: "c1", title: "Friday dinner", updatedAt: "2026-12-20T18:00:00Z" },
            { id: "c2", title: "Patio seating", updatedAt: "2026-12-20T17:00:00Z" },
          ],
          activeId: "c1",
          onOpen,
          onNew,
          onDelete,
          now: new Date("2026-12-20T19:00:00Z"),
        }}
      />
    );

    expect(screen.getAllByRole("status")).toHaveLength(1);
    // Visible words, not a bare icon (#15205).
    const historyButton = screen.getByRole("button", { name: "History" });
    expect(historyButton).toHaveTextContent("History");
    await user.click(historyButton);
    expect(screen.getByRole("button", { name: "Back to chat" })).toHaveTextContent("Back to chat");

    expect(screen.getByRole("searchbox", { name: "Search chats" })).toBeInTheDocument();
    // ChatHistory suppresses its own role="status" inside ChatPanel.
    expect(screen.getAllByRole("status")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /^Patio seating/ }));
    expect(onOpen).toHaveBeenCalledWith("c2");
    expect(screen.queryByRole("searchbox", { name: "Search chats" })).toBeNull();
  });

  it("opens the Agent Scope & Memory popover from the header", async () => {
    const user = userEvent.setup();
    const stream: ChatStreamFn = async function* () {};

    render(
      <ChatPanel
        {...BASE}
        stream={stream}
        agentScope={{
          label: "Agent scope & memory",
          title: "Scope & memory",
          content: (
            <div>
              <p>Reservations: Confirm</p>
              <p>Prefers corner booths for VIPs</p>
            </div>
          ),
        }}
      />
    );

    const scope = screen.getByRole("button", { name: "Agent scope & memory" });
    expect(scope).toHaveTextContent("Agent scope & memory");
    await user.click(scope);
    expect(screen.getByText("Reservations: Confirm")).toBeInTheDocument();
    expect(screen.getByText("Prefers corner booths for VIPs")).toBeInTheDocument();
  });

  it("renders Steer and Queue controls while streaming with draft text, and steers cleanly", async () => {
    const user = userEvent.setup();
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const stream: ChatStreamFn = async function* (req) {
      bodies.push(req.body as { messages: Array<{ role: string; content: string }> });
      if (bodies.length === 1) {
        yield { type: "text", content: "Checking Friday..." };
        await firstGate;
      } else {
        yield { type: "text", content: "Switched to Saturday." };
      }
    };

    render(<ChatPanel {...BASE} stream={stream} />);
    const input = screen.getByRole("textbox", { name: /chat input/i });
    await user.type(input, "Check Friday{Enter}");
    await screen.findByText("Checking Friday...");

    await user.type(input, "Actually check Saturday");
    expect(screen.getByRole("button", { name: "Steer" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Queue" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Steer" }));
    await screen.findByText("Switched to Saturday.");
    await act(async () => {
      releaseFirst();
      await Promise.resolve();
    });

    expect(bodies).toHaveLength(2);
    expect(bodies[1]?.messages).toEqual([
      { role: "user", content: "Check Friday" },
      { role: "assistant", content: "Checking Friday..." },
      { role: "user", content: "Actually check Saturday" },
    ]);
  });

  it("renders actionable primary recovery and handoff buttons on permission_denied", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const onHandoff = vi.fn(() => Promise.resolve());
    const stream: ChatStreamFn = async function* () {
      yield { type: "permission_denied", toolName: "update_venue_settings", reason: "denied" };
    };

    render(
      <ChatPanel
        {...BASE}
        stream={stream}
        onNavigate={onNavigate}
        onHandoff={onHandoff}
        handoffDraft={{
          reason: "Manager permission needed",
          summary: "Staff tried to change settings",
          suggestedNextStep: "Review settings",
        }}
        describeDenial={(denial) =>
          denial.toolName === "update_venue_settings"
            ? {
                message: "Chat cannot edit venue settings.",
                primaryAction: {
                  label: "Open settings",
                  target: { page: "settings" },
                },
                allowHandoff: true,
              }
            : undefined
        }
      />
    );

    await user.type(screen.getByRole("textbox", { name: /chat input/i }), "Change settings{Enter}");
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Chat cannot edit venue settings.")).toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: "Open settings" }));
    expect(onNavigate).toHaveBeenCalledWith({ page: "settings" });

    await user.click(within(alert).getByRole("button", { name: "Hand off to manager" }));
    expect(screen.getByText("Hand off to a manager?")).toBeInTheDocument();
  });

  it("sends selected and skipped steps when proceeding with a partial plan", async () => {
    const user = userEvent.setup();
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    const stream: ChatStreamFn = async function* (req) {
      bodies.push(req.body as { messages: Array<{ role: string; content: string }> });
      if (bodies.length === 1) {
        yield {
          type: "plan",
          planId: "p1",
          steps: [
            { id: "find", label: "Find bookings" },
            { id: "move", label: "Move to 8pm" },
            { id: "notify", label: "Notify guests" },
          ],
        };
      } else {
        yield { type: "text", content: "Done." };
      }
    };

    render(<ChatPanel {...BASE} stream={stream} />);
    await user.type(screen.getByRole("textbox", { name: /chat input/i }), "Move 7pm{Enter}");
    await screen.findByRole("heading", { name: "Plan: 3 steps" });

    const checkboxes = screen.getAllByRole("checkbox");
    await user.click(checkboxes[2]!); // uncheck Notify guests
    await user.click(screen.getByRole("button", { name: "Proceed (2/3)" }));
    await screen.findByText("Done.");

    expect(bodies[1]?.messages.at(-1)?.content).toContain("Find bookings; Move to 8pm");
    expect(bodies[1]?.messages.at(-1)?.content).toContain("Notify guests");
  });
});
