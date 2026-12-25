import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UseChatStreamOptions, UseChatStreamReturn } from "./useChatStream.js";

const loadEarlier = vi.fn();
let hookReturn: UseChatStreamReturn;
let lastOptions: UseChatStreamOptions | null = null;

vi.mock("./useChatStream", () => ({
  useChatStream: (options: UseChatStreamOptions) => {
    lastOptions = options;
    return hookReturn;
  },
}));

import { ChatPanel } from "./ChatPanel";

const props = {
  onClose: vi.fn(),
  api: "/api/gen/agent",
  getAccessToken: () => "token",
  async *stream() {
    yield { type: "text", content: "hi" };
  },
  domainContext: { schemas: [] },
  standalone: true,
};

function hook(over: Partial<UseChatStreamReturn> = {}): UseChatStreamReturn {
  return {
    messages: [{ role: "user", content: "hello" }],
    isStreaming: false,
    isConfirming: false,
    isConfirmingElsewhere: false,
    error: null,
    pendingAction: null,
    proposals: [],
    saved: [],
    queued: null,
    activeTool: null,
    activity: [],
    plan: null,
    answerPlan: vi.fn(),
    permissionDenials: [],
    send: vi.fn(),
    steer: vi.fn(),
    stop: vi.fn(),
    retry: vi.fn(),
    reset: vi.fn(),
    confirmAction: vi.fn(),
    cancelAction: vi.fn(),
    hasEarlier: true,
    isLoadingEarlier: false,
    loadEarlier,
    ...over,
  };
}

describe("ChatPanel earlier messages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hookReturn = hook();
  });

  it("offers earlier messages when the stored copy has them, and loads them on click", async () => {
    render(<ChatPanel {...props} />);

    await userEvent.setup().click(screen.getByRole("button", { name: /earlier messages/i }));

    expect(loadEarlier).toHaveBeenCalledTimes(1);
  });

  it("loads them when the log is scrolled to its top", () => {
    render(<ChatPanel {...props} />);

    const log = screen.getByRole("group", { name: /chat/i });
    log.scrollTop = 0;
    fireEvent.scroll(log);

    expect(loadEarlier).toHaveBeenCalledTimes(1);
  });

  it("offers nothing when there is nothing earlier", () => {
    hookReturn = hook({ hasEarlier: false });
    render(<ChatPanel {...props} />);

    expect(screen.queryByRole("button", { name: /earlier messages/i })).toBeNull();
  });

  it("passes the stored copy on to the chat", () => {
    const remote = {
      load: vi.fn(),
      loadEarlier: vi.fn(),
      create: vi.fn(),
      putMessage: vi.fn(),
      setProposal: vi.fn(),
    };
    render(<ChatPanel {...props} storageKey="k" remote={remote} />);

    expect(lastOptions?.remote).toBe(remote);
  });
});
