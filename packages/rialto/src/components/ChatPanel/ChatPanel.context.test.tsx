import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { ChatPanel, type ChatPanelProps } from "./ChatPanel";
import type { ChatStreamRequest } from "./chatStreamWire";

function setup(props: Partial<ChatPanelProps> = {}) {
  const user = userEvent.setup();
  const bodies: Record<string, unknown>[] = [];
  const element = (next: Partial<ChatPanelProps>) => (
    <ChatPanel
      standalone
      onClose={() => {}}
      api="/api/gen/agent"
      stream={async function* (request: ChatStreamRequest) {
        bodies.push(request.body as Record<string, unknown>);
        yield* [];
      }}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
      {...next}
    />
  );
  const view = render(element(props));
  const rerender = (next: Partial<ChatPanelProps>) => view.rerender(element(next));
  async function say(text: string) {
    await user.type(screen.getByRole("textbox", { name: /chat input/i }), `${text}{Enter}`);
  }
  return { user, bodies, say, rerender };
}

describe("ChatPanel context chip (#12021)", () => {
  it("shows no chip without a contextLabel, and requests are unchanged", async () => {
    const { bodies, say } = setup({ requestContext: { venueId: "v1" } });
    expect(screen.queryByRole("group", { name: "What the agent can see" })).not.toBeInTheDocument();
    await say("hi");
    expect(bodies[0]).toMatchObject({ venueId: "v1" });
    expect(bodies[0]).not.toHaveProperty("reservationId");
  });

  it("names the open record and sends its context with each request", async () => {
    const { bodies, say } = setup({
      contextLabel: "Reservation #123 · Fri 7pm",
      screenContext: { reservationId: "123" },
      requestContext: { venueId: "v1" },
    });
    expect(screen.getByRole("group", { name: "What the agent can see" })).toHaveTextContent(
      "Reservation #123 · Fri 7pm"
    );
    await say("hi");
    expect(bodies[0]).toMatchObject({ venueId: "v1", reservationId: "123" });
  });

  it("omits the screen from the next request once removed, but keeps the rest", async () => {
    const onContextRemove = vi.fn();
    const { user, bodies, say } = setup({
      contextLabel: "Reservation #123",
      screenContext: { reservationId: "123" },
      requestContext: { venueId: "v1" },
      onContextRemove,
    });
    await user.click(screen.getByRole("button", { name: "Stop using this screen" }));
    expect(onContextRemove).toHaveBeenCalledTimes(1);
    await say("hi");
    expect(bodies[0]).toMatchObject({ venueId: "v1" });
    expect(bodies[0]).not.toHaveProperty("reservationId");
  });

  it("sends the screen again after Use this screen", async () => {
    const { user, bodies, say } = setup({
      contextLabel: "Reservation #123",
      screenContext: { reservationId: "123" },
    });
    await user.click(screen.getByRole("button", { name: "Stop using this screen" }));
    await user.click(screen.getByRole("button", { name: "Use this screen" }));
    await say("hi");
    expect(bodies[0]).toMatchObject({ reservationId: "123" });
  });

  it("shares a different screen afresh after navigating, even if the last was removed", async () => {
    const { user, bodies, say, rerender } = setup({
      contextLabel: "Reservation #123",
      screenContext: { reservationId: "123" },
    });
    await user.click(screen.getByRole("button", { name: "Stop using this screen" }));
    expect(screen.getByText("Not shared with the agent")).toBeInTheDocument();
    rerender({ contextLabel: "Reservation #456", screenContext: { reservationId: "456" } });
    expect(screen.queryByText("Not shared with the agent")).not.toBeInTheDocument();
    await say("hi");
    expect(bodies[0]).toMatchObject({ reservationId: "456" });
  });
});
