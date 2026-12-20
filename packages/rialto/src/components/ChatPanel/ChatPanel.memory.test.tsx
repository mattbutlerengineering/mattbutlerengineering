import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ChatPanel } from "./ChatPanel.js";
import type { ChatStreamFn } from "./useChatStream.js";

const DOMAIN_CONTEXT = { schemas: [] };

function makeStream(lines: unknown[], capturedBodies: unknown[] = []): ChatStreamFn {
  return async function* (req) {
    capturedBodies.push(req.body);
    for (const line of lines) {
      yield line;
    }
  };
}

describe("ChatPanel memory controls (#12055)", () => {
  it("shows incognito toggle, status notice, and sends incognito: true in request body", async () => {
    const bodies: unknown[] = [];
    const onIncognitoChange = vi.fn();

    render(
      <ChatPanel
        standalone
        onClose={vi.fn()}
        api="/api/gen/agent"
        stream={makeStream([{ type: "text", content: "Private reply" }], bodies)}
        domainContext={DOMAIN_CONTEXT}
        getAccessToken={() => "tok"}
        incognito
        onIncognitoChange={onIncognitoChange}
      />
    );

    const toggle = screen.getByRole("button", { name: "Incognito" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText("Incognito is on — memory and chat history are paused.")
    ).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(onIncognitoChange).toHaveBeenCalledWith(false);

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Check tonight" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Private reply")).toBeInTheDocument();
    expect(bodies[0]).toMatchObject({ incognito: true });
  });

  it("renders Memory updated pill with Manage button on memory_updated events", async () => {
    const onManageMemory = vi.fn();

    render(
      <ChatPanel
        standalone
        onClose={vi.fn()}
        api="/api/gen/agent"
        stream={makeStream([
          { type: "memory_updated", id: "mem_1", content: "Prefer patio for VIPs" },
          { type: "text", content: "Got it, I will remember that." },
        ])}
        domainContext={DOMAIN_CONTEXT}
        getAccessToken={() => "tok"}
        onManageMemory={onManageMemory}
      />
    );

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Remember to put VIPs on the patio" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Memory updated")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Manage" }));
    expect(onManageMemory).toHaveBeenCalledTimes(1);
  });
});
