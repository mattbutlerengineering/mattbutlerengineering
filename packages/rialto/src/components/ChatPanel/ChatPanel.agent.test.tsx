import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { vi, describe, it, expect, beforeEach } from "vitest";
import type { UseChatStreamReturn } from "./useChatStream.js";

const answerPlan = vi.fn();

let mockHookReturn: UseChatStreamReturn;

function baseReturn(): UseChatStreamReturn {
  return {
    messages: [{ role: "user", content: "move the 7pm" }],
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
    answerPlan,
    permissionDenials: [],
    send: vi.fn(),
    steer: vi.fn(),
    stop: vi.fn(),
    retry: vi.fn(),
    reset: vi.fn(),
    confirmAction: vi.fn(),
    cancelAction: vi.fn(),
    hasEarlier: false,
    isLoadingEarlier: false,
    loadEarlier: vi.fn(),
  };
}

vi.mock("./useChatStream", () => ({ useChatStream: () => mockHookReturn }));

import { ChatPanel } from "./ChatPanel";

const props = {
  onClose: vi.fn(),
  api: "/api/agent",
  getAccessToken: () => "token",
  async *stream() {},
  domainContext: { schemas: [] },
  standalone: true,
};

const PLAN = {
  planId: "p1",
  steps: [
    { id: "a", label: "Find the bookings" },
    { id: "b", label: "Move them" },
  ],
};

describe("ChatPanel agent activity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHookReturn = baseReturn();
  });

  it("shows the tool steps through AgentActivity in the host's words", () => {
    mockHookReturn = {
      ...baseReturn(),
      isStreaming: true,
      activeTool: "check_tables",
      activity: [
        { id: "0", tool: "list_bookings", status: "done" },
        { id: "1", tool: "check_tables", status: "running" },
      ],
    };
    render(
      <ChatPanel
        {...props}
        describeTool={(tool) =>
          tool === "check_tables" ? "Checking tables" : "Looking up bookings"
        }
      />
    );
    const group = screen.getByRole("group", { name: "Agent activity" });
    const rows = within(group).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Looking up bookings");
    expect(rows[0]).toHaveTextContent("Done");
    expect(rows[1]).toHaveTextContent("Checking tables");
    expect(rows[1]).toHaveTextContent("Running");
  });

  it("keeps one live region: AgentActivity is not one", () => {
    mockHookReturn = {
      ...baseReturn(),
      isStreaming: true,
      activeTool: "check_tables",
      activity: [{ id: "1", tool: "check_tables", status: "running" }],
    };
    render(<ChatPanel {...props} />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(
      within(screen.getByRole("group", { name: "Agent activity" })).queryByRole("status")
    ).toBeNull();
  });

  it("shows no activity group when no tool ran", () => {
    render(<ChatPanel {...props} />);
    expect(screen.queryByRole("group", { name: "Agent activity" })).toBeNull();
  });
});

describe("ChatPanel plan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHookReturn = { ...baseReturn(), plan: { ...PLAN, status: "proposed" } };
  });

  it("shows a proposed plan with its steps", () => {
    render(<ChatPanel {...props} />);
    expect(screen.getByRole("heading", { name: "Plan: 2 steps" })).toBeInTheDocument();
    expect(screen.getByText("Find the bookings")).toBeInTheDocument();
  });

  it("answers Proceed and Cancel by plan id", async () => {
    const user = userEvent.setup();
    render(<ChatPanel {...props} />);
    await user.click(screen.getByRole("button", { name: "Proceed" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(answerPlan).toHaveBeenNthCalledWith(1, "p1", "proceed");
    expect(answerPlan).toHaveBeenNthCalledWith(2, "p1", "cancel");
  });

  it("moves focus to the composer on Edit, so staff can say what to change", async () => {
    const user = userEvent.setup();
    render(<ChatPanel {...props} />);
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("textbox")).toHaveFocus();
  });

  it("follows the steps done while the plan runs", () => {
    mockHookReturn = {
      ...baseReturn(),
      isStreaming: true,
      plan: { ...PLAN, status: "running" },
      activity: [{ id: "0", tool: "list_bookings", status: "done" }],
    };
    render(<ChatPanel {...props} />);
    const rows = within(screen.getByRole("group", { name: "Plan: 2 steps" })).getAllByRole(
      "listitem"
    );
    expect(rows[0]).toHaveTextContent("Done");
    expect(rows[1]).toHaveTextContent("In progress");
    expect(screen.queryByRole("button", { name: "Proceed" })).toBeNull();
  });

  it("shows every step done once the plan has finished", () => {
    mockHookReturn = { ...baseReturn(), plan: { ...PLAN, status: "done" } };
    render(<ChatPanel {...props} />);
    const rows = screen.getAllByRole("listitem");
    expect(rows.every((row) => row.textContent?.includes("Done"))).toBe(true);
  });

  it("holds the plan's buttons while another chat is saving", () => {
    mockHookReturn = {
      ...baseReturn(),
      plan: { ...PLAN, status: "proposed" },
      isConfirmingElsewhere: true,
    };
    render(<ChatPanel {...props} />);
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
  });

  it("has no axe violations with a plan and activity", async () => {
    mockHookReturn = {
      ...baseReturn(),
      plan: { ...PLAN, status: "proposed" },
      activity: [{ id: "0", tool: "list_bookings", status: "done" }],
    };
    const { container } = render(<ChatPanel {...props} />);
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });
});
