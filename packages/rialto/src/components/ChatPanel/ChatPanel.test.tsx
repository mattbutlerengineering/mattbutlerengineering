import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { vi, describe, it, expect, beforeEach } from "vitest";
import type { UseChatStreamOptions, UseChatStreamReturn } from "./useChatStream.js";

const mockSend = vi.fn();
const mockStop = vi.fn();
const mockRetry = vi.fn();
const mockReset = vi.fn();
const mockConfirmAction = vi.fn();
const mockCancelAction = vi.fn();

let mockHookReturn: UseChatStreamReturn = {
  messages: [],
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
  send: mockSend,
  steer: vi.fn(),
  stop: mockStop,
  retry: mockRetry,
  reset: mockReset,
  confirmAction: mockConfirmAction,
  cancelAction: mockCancelAction,
  hasEarlier: false,
  isLoadingEarlier: false,
  loadEarlier: vi.fn(),
};

let lastHookOptions: UseChatStreamOptions | null = null;

vi.mock("./useChatStream", () => ({
  useChatStream: (options: UseChatStreamOptions) => {
    lastHookOptions = options;
    return mockHookReturn;
  },
}));

import { ChatPanel } from "./ChatPanel";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { enUS } from "../../i18n/messages";
import { esMX } from "../../i18n/locales/es-MX";
import { frCA } from "../../i18n/locales/fr-CA";

const defaultProps = {
  onClose: vi.fn(),
  api: "/api/gen/agent",
  getAccessToken: () => "token",
  async *stream() {
    yield { type: "text", content: "hi" };
  },
  domainContext: {
    schemas: [{ name: "Reservation", description: "A booking", fields: "id, guestName" }],
  },
};

describe("ChatPanel", () => {
  beforeEach(() => {
    mockHookReturn = {
      messages: [],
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
      send: mockSend,
      steer: vi.fn(),
      stop: mockStop,
      retry: mockRetry,
      reset: mockReset,
      confirmAction: mockConfirmAction,
      cancelAction: mockCancelAction,
      hasEarlier: false,
      isLoadingEarlier: false,
      loadEarlier: vi.fn(),
    };
    vi.clearAllMocks();
  });

  it("renders a drawer with input bar", () => {
    render(<ChatPanel {...defaultProps} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /chat input/i })).toBeInTheDocument();
  });

  it("submits message on enter and clears input", async () => {
    const user = userEvent.setup();
    render(<ChatPanel {...defaultProps} />);

    const input = screen.getByRole("textbox", { name: /chat input/i });
    await user.type(input, "what is available?{Enter}");

    expect(mockSend).toHaveBeenCalledWith("what is available?");
    expect(input).toHaveValue("");
  });

  it("does not submit empty messages", async () => {
    const user = userEvent.setup();
    render(<ChatPanel {...defaultProps} />);

    const input = screen.getByRole("textbox", { name: /chat input/i });
    await user.type(input, "{Enter}");

    expect(mockSend).not.toHaveBeenCalled();
  });

  it("calls onClose when close button is clicked", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<ChatPanel {...defaultProps} onClose={onClose} />);

    const closeBtn = screen.getByRole("button", { name: /close/i });
    await user.click(closeBtn);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders user and assistant messages", () => {
    mockHookReturn = {
      ...mockHookReturn,
      messages: [
        { role: "user", content: "hello" },
        { role: "assistant", content: "hi there" },
      ],
    };

    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByText("hello")).toBeInTheDocument();
    expect(screen.getByText("hi there")).toBeInTheDocument();
  });

  // Registry components implement json-render's ComponentRenderProps contract:
  // they read `element.props`, receive `emit`/`on` functions, and nest rendered
  // `children` — they do NOT take their props spread onto them.
  const ContractCard = ({
    element,
    children,
    emit,
    on,
  }: {
    element: { key: string; type: string; props: Record<string, unknown> };
    children?: React.ReactNode;
    emit: (event: string) => void;
    on: (event: string) => unknown;
  }) => (
    <div data-testid={`card-${element.key}`} data-emit-type={typeof emit} data-on-type={typeof on}>
      {String(element.props.title ?? "")}
      {children}
    </div>
  );

  it("renders markdown in an assistant reply and leaves a user message as typed", () => {
    mockHookReturn = {
      ...mockHookReturn,
      messages: [
        { role: "user", content: "is **T5** free?" },
        { role: "assistant", content: "Table **T5** is occupied.\n- B1 is free\n- B2 is free" },
      ],
    };
    const { container } = render(<ChatPanel {...defaultProps} />);
    expect(screen.getByText("is **T5** free?")).toBeInTheDocument();
    expect(container.ownerDocument.querySelector("strong")).toHaveTextContent("T5");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "B1 is free",
      "B2 is free",
    ]);
  });

  it("invokes registry components with json-render's ComponentRenderProps contract", () => {
    const registry = { Card: ContractCard };

    mockHookReturn = {
      ...mockHookReturn,
      messages: [
        {
          role: "assistant",
          content: "Here are your slots:",
          elements: [{ id: "el-1", type: "Card", props: { title: "7pm Slot" } }],
        },
      ],
    };

    render(<ChatPanel {...defaultProps} registry={registry} />);

    const card = screen.getByTestId("card-el-1");
    expect(card).toBeInTheDocument();
    expect(screen.getByText("7pm Slot")).toBeInTheDocument();
    expect(card).toHaveAttribute("data-emit-type", "function");
    expect(card).toHaveAttribute("data-on-type", "function");
  });

  it("nests children by id instead of rendering a flat list", () => {
    const registry = { Card: ContractCard };

    mockHookReturn = {
      ...mockHookReturn,
      messages: [
        {
          role: "assistant",
          content: "",
          elements: [
            { id: "parent", type: "Card", props: { title: "Parent" }, children: ["child"] },
            { id: "child", type: "Card", props: { title: "Child" } },
          ],
        },
      ],
    };

    render(<ChatPanel {...defaultProps} registry={registry} />);

    const parent = screen.getByTestId("card-parent");
    const child = screen.getByTestId("card-child");
    expect(parent).toContainElement(child);
    // The child renders once, nested — not a second time as a top-level sibling.
    expect(screen.getAllByTestId("card-child")).toHaveLength(1);
  });

  it("renders an unknown-type parent's known children inside its placeholder", () => {
    const registry = { Card: ContractCard };

    mockHookReturn = {
      ...mockHookReturn,
      messages: [
        {
          role: "assistant",
          content: "",
          elements: [
            { id: "p", type: "NotInCatalog", props: { title: "Mystery" }, children: ["c"] },
            { id: "c", type: "Card", props: { title: "Real child" } },
          ],
        },
      ],
    };

    render(<ChatPanel {...defaultProps} registry={registry} />);

    // The child is referenced (not a root), so it must render inside the
    // unknown parent's placeholder rather than disappearing entirely.
    expect(screen.getByText("Real child")).toBeInTheDocument();
  });

  it("renders cyclic children references without recursing forever", () => {
    const registry = { Card: ContractCard };

    mockHookReturn = {
      ...mockHookReturn,
      messages: [
        {
          role: "assistant",
          content: "",
          elements: [
            { id: "a", type: "Card", props: { title: "A" }, children: ["b"] },
            { id: "b", type: "Card", props: { title: "B" }, children: ["a"] },
          ],
        },
      ],
    };

    render(<ChatPanel {...defaultProps} registry={registry} />);

    expect(screen.getAllByText("A").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("B").length).toBeGreaterThanOrEqual(1);
  });

  it("strips dangerous props from element specs", () => {
    const Spy = ({ element }: { element: { props: Record<string, unknown> } }) => (
      <div
        data-testid="spy"
        data-has-dangerous={String("dangerouslySetInnerHTML" in element.props)}
        data-has-onclick={String("onClick" in element.props)}
        data-has-ref={String("ref" in element.props)}
      >
        {String(element.props.title ?? "")}
      </div>
    );
    const registry = { Alert: Spy };

    mockHookReturn = {
      ...mockHookReturn,
      messages: [
        {
          role: "assistant",
          content: "",
          elements: [
            {
              id: "xss-1",
              type: "Alert",
              props: {
                title: "safe",
                dangerouslySetInnerHTML: { __html: "<script>alert(1)</script>" },
                onClick: "alert(2)",
                ref: "steal-ref",
              },
            },
          ],
        },
      ],
    };

    render(<ChatPanel {...defaultProps} registry={registry} />);

    const spy = screen.getByTestId("spy");
    expect(spy).toHaveAttribute("data-has-dangerous", "false");
    expect(spy).toHaveAttribute("data-has-onclick", "false");
    expect(spy).toHaveAttribute("data-has-ref", "false");
    expect(spy).toHaveTextContent("safe");
  });

  it("falls back to type label when no registry is provided", () => {
    mockHookReturn = {
      ...mockHookReturn,
      messages: [
        { role: "user", content: "show slots" },
        {
          role: "assistant",
          content: "Here are the slots:",
          elements: [{ id: "card-1", type: "Card", props: { title: "7pm" }, children: [] }],
        },
      ],
    };

    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByText("Here are the slots:")).toBeInTheDocument();
    expect(screen.getByTestId("chat-elements")).toBeInTheDocument();
  });

  it("renders confirmation prompt when pendingAction exists", () => {
    mockHookReturn = {
      ...mockHookReturn,
      pendingAction: {
        actionId: "call-3",
        toolName: "create_reservation",
        toolInput: { guestName: "Smith", date: "2026-05-18", time: "19:00", partySize: 4 },
      },
    };

    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByText(/create reservation/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /confirm/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeInTheDocument();
  });

  it("calls confirmAction when confirm button clicked", async () => {
    const user = userEvent.setup();
    mockHookReturn = {
      ...mockHookReturn,
      pendingAction: {
        actionId: "call-3",
        toolName: "create_reservation",
        toolInput: { guestName: "Smith" },
      },
    };

    render(<ChatPanel {...defaultProps} />);

    await user.click(screen.getByRole("button", { name: /confirm/i }));
    expect(mockConfirmAction).toHaveBeenCalledOnce();
  });

  it("calls cancelAction when cancel button clicked", async () => {
    const user = userEvent.setup();
    mockHookReturn = {
      ...mockHookReturn,
      pendingAction: {
        actionId: "call-3",
        toolName: "cancel_reservation",
        toolInput: { reservationId: "r1" },
      },
    };

    render(<ChatPanel {...defaultProps} />);

    await user.click(screen.getByRole("button", { name: /cancel/i }));
    expect(mockCancelAction).toHaveBeenCalledOnce();
  });

  it("renders the host's description of a pending action instead of raw tool input", () => {
    mockHookReturn = {
      ...mockHookReturn,
      pendingAction: {
        actionId: "a1",
        toolName: "seat_walk_in",
        toolInput: { partySize: 2, tableId: "cmti2ghiw000801b7fbufnw56", guestName: "Lee" },
      },
    };
    render(
      <ChatPanel
        {...defaultProps}
        describeAction={(action) => ({
          title: "Seat walk-in",
          details: [
            { label: "Party size", value: String(action.toolInput.partySize) },
            { label: "Table", value: "Patio 2" },
          ],
        })}
      />
    );

    expect(screen.getByText("Seat walk-in")).toBeInTheDocument();
    expect(screen.getByText(/Patio 2/)).toBeInTheDocument();
    expect(screen.queryByText(/cmti2ghiw/)).toBeNull();
  });

  it("shows a message's note under it (e.g. a cancelled action)", () => {
    mockHookReturn = {
      ...mockHookReturn,
      messages: [
        { role: "user", content: "seat Lee" },
        { role: "assistant", content: "Seat Lee at lml?", note: "Cancelled. Nothing was changed." },
      ],
    };
    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByText("Cancelled. Nothing was changed.")).toBeInTheDocument();
  });

  it("shows the raw fallback title in sentence case, without CSS title-casing", () => {
    mockHookReturn = {
      ...mockHookReturn,
      pendingAction: { actionId: "a1", toolName: "seat_walk_in", toolInput: {} },
    };
    render(<ChatPanel {...defaultProps} />);

    // Text, not CSS: "Seat walk in", never "Seat Walk In" (a translated host
    // title like "Sentar a un cliente" must not become "Sentar A Un Cliente").
    expect(screen.getByText("Seat walk in")).toBeInTheDocument();
  });

  it("displays tool input details in confirmation prompt", () => {
    mockHookReturn = {
      ...mockHookReturn,
      pendingAction: {
        actionId: "call-3",
        toolName: "seat_walk_in",
        toolInput: { partySize: 3, guestName: "Jones" },
      },
    };

    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByText(/partySize/)).toBeInTheDocument();
    expect(screen.getByText(/Jones/)).toBeInTheDocument();
  });

  it("shows a visible error with a Try again action when the send fails", async () => {
    const user = userEvent.setup();
    mockHookReturn = {
      ...mockHookReturn,
      messages: [{ role: "user", content: "book a table" }],
      error: new Error("Request failed: Internal Server Error"),
    };

    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Request failed: Internal Server Error");

    const retryButton = screen.getByRole("button", { name: /try again/i });
    expect(retryButton).toBeEnabled();
    await user.click(retryButton);
    expect(mockRetry).toHaveBeenCalledOnce();
  });

  it("announces the running tool while a tool call is in flight", () => {
    mockHookReturn = {
      ...mockHookReturn,
      isStreaming: true,
      messages: [{ role: "user", content: "find it" }],
      activeTool: "lookup_reservation",
    };

    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByRole("status")).toHaveTextContent("lookup reservation");
  });

  it("words a refused tool call for staff, with what to do instead (#11444)", () => {
    mockHookReturn = {
      ...mockHookReturn,
      messages: [{ role: "user", content: "cancel it" }],
      permissionDenials: [
        {
          toolName: "cancel_reservation",
          reason: 'Tool "cancel_reservation" is not allowed in gen sessions',
        },
      ],
    };

    render(<ChatPanel {...defaultProps} describeTool={() => "Preparing the change"} />);

    expect(screen.getByRole("alert").textContent).toBe(
      "Preparing the change: chat is not allowed to do this. Do it yourself outside chat."
    );
  });

  it("sends staff to no page for a refused tool that has none (#11468)", () => {
    mockHookReturn = {
      ...mockHookReturn,
      messages: [{ role: "user", content: "search the web" }],
      permissionDenials: [{ toolName: "WebSearch", reason: "Not allowed" }],
    };

    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByRole("alert")).not.toHaveTextContent(/page/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/outside chat/i);
  });

  it("never shows a refused tool's underscored name without describeTool (#11444)", () => {
    mockHookReturn = {
      ...mockHookReturn,
      messages: [{ role: "user", content: "cancel it" }],
      permissionDenials: [{ toolName: "cancel_reservation", reason: "Not allowed" }],
    };

    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByRole("alert")).toHaveTextContent(/^Cancel reservation: chat is not/);
  });

  it("re-enables the composer after a send failure", () => {
    mockHookReturn = {
      ...mockHookReturn,
      isStreaming: false,
      isConfirming: false,
      isConfirmingElsewhere: false,
      error: new Error("Request failed: Internal Server Error"),
    };

    render(<ChatPanel {...defaultProps} />);

    const input = screen.getByRole("textbox", { name: /chat input/i });
    expect(input).toBeEnabled();
  });

  it("offers starter suggestions on an empty conversation and sends one on click", async () => {
    const user = userEvent.setup();
    render(
      <ChatPanel {...defaultProps} suggestions={["How does tonight look?", "Seat a walk-in"]} />
    );

    await user.click(screen.getByRole("button", { name: "How does tonight look?" }));

    expect(mockSend).toHaveBeenCalledWith("How does tonight look?");
  });

  it("hides suggestions once the conversation has started", () => {
    mockHookReturn = { ...mockHookReturn, messages: [{ role: "user", content: "hi" }] };
    render(<ChatPanel {...defaultProps} suggestions={["How does tonight look?"]} />);

    expect(screen.queryByRole("button", { name: "How does tonight look?" })).toBeNull();
  });

  it("shows a typing indicator on every turn while waiting for the reply", () => {
    mockHookReturn = {
      ...mockHookReturn,
      isStreaming: true,
      messages: [
        { role: "user", content: "first" },
        { role: "assistant", content: "answer" },
        { role: "user", content: "second" },
      ],
    };
    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByRole("status")).toHaveTextContent("Generating reply");
  });

  it("replaces Send with Stop while a reply is streaming", async () => {
    const user = userEvent.setup();
    mockHookReturn = {
      ...mockHookReturn,
      isStreaming: true,
      messages: [{ role: "user", content: "hi" }],
    };
    render(<ChatPanel {...defaultProps} />);

    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Stop" }));

    expect(mockStop).toHaveBeenCalled();
  });

  it("scrolls the conversation to the newest message", () => {
    const scrollTo = vi.fn();
    const original = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = scrollTo;
    try {
      mockHookReturn = {
        ...mockHookReturn,
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", content: "hello" },
        ],
      };
      render(<ChatPanel {...defaultProps} />);

      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: expect.any(Number) }));
    } finally {
      HTMLElement.prototype.scrollTo = original;
    }
  });

  it("passes axe", async () => {
    const { container } = render(<ChatPanel {...defaultProps} />);
    const results = await axe(container, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(results).toHaveNoViolations();
  });

  it("passes axe with starter suggestions", async () => {
    const { container } = render(
      <ChatPanel {...defaultProps} suggestions={["How does tonight look?", "Seat a walk-in"]} />
    );
    const results = await axe(container, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(results).toHaveNoViolations();
  });

  it("passes axe while streaming (Stop button + typing indicator)", async () => {
    mockHookReturn = {
      ...mockHookReturn,
      isStreaming: true,
      messages: [{ role: "user", content: "hi" }],
    };
    const { container } = render(<ChatPanel {...defaultProps} />);
    const results = await axe(container, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(results).toHaveNoViolations();
  });

  it("shows the host's wording for a running tool instead of the tool name", () => {
    mockHookReturn = {
      ...mockHookReturn,
      isStreaming: true,
      activeTool: "list_today_reservations",
      messages: [{ role: "user", content: "tonight?" }],
    };
    render(
      <ChatPanel
        {...defaultProps}
        describeTool={(tool) =>
          tool === "list_today_reservations" ? "Checking reservations" : tool
        }
      />
    );

    expect(screen.getByRole("status")).toHaveTextContent("Checking reservations");
    expect(screen.queryByText(/list today reservations/)).toBeNull();
  });

  it("keeps the host's capitals in the running tool line", () => {
    const css = readFileSync(join(__dirname, "../AgentActivity/AgentActivity.module.css"), "utf8");
    const rule = /\.label\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).not.toBe("");
    expect(rule).not.toContain("text-transform");
  });

  it("offers New chat once there is a conversation, and it starts one over", async () => {
    const user = userEvent.setup();
    mockHookReturn = {
      ...mockHookReturn,
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "Hello." },
      ],
    };
    render(<ChatPanel {...defaultProps} storageKey="chat:test" />);

    await user.click(screen.getByRole("button", { name: "New chat" }));

    expect(mockReset).toHaveBeenCalledTimes(1);
  });

  it("disables New chat while a confirmed write is in flight", () => {
    mockHookReturn = {
      ...mockHookReturn,
      isConfirming: true,
      isConfirmingElsewhere: false,
      messages: [{ role: "user", content: "hi" }],
    };
    render(<ChatPanel {...defaultProps} storageKey="chat:test" />);

    expect(screen.getByRole("button", { name: "New chat" })).toBeDisabled();
  });

  it("shows a disabled New chat as disabled", () => {
    const css = readFileSync(join(__dirname, "ChatPanel.module.css"), "utf8");
    const rule = /\.newChat:disabled\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).toContain("opacity: 0.5");
    expect(rule).toContain("cursor: not-allowed");
  });

  it("gives the toolbar (Incognito, New chat) space above it in standalone mode, not flush against the header divider (#15203)", () => {
    const css = readFileSync(join(__dirname, "ChatPanel.module.css"), "utf8");
    const rule = /\.standalone\s*>\s*\.body\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).toMatch(/padding-block-start:\s*var\(--rialto-space-/);
  });

  it("offers no New chat in a chat that keeps nothing, such as a form's", () => {
    mockHookReturn = { ...mockHookReturn, messages: [{ role: "user", content: "hi" }] };
    render(<ChatPanel {...defaultProps} />);

    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
  });

  it("does not offer New chat on an empty conversation", () => {
    render(<ChatPanel {...defaultProps} />);
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
  });

  it("passes its storageKey to the conversation", () => {
    render(<ChatPanel {...defaultProps} storageKey="chat:u1:v1" />);
    expect(lastHookOptions?.storageKey).toBe("chat:u1:v1");
  });

  it("hands a message typed while a reply streams to send, which queues it", async () => {
    const user = userEvent.setup();
    mockHookReturn = {
      ...mockHookReturn,
      isStreaming: true,
      messages: [{ role: "user", content: "hi" }],
    };
    render(<ChatPanel {...defaultProps} />);

    await user.type(screen.getByRole("textbox"), "another{Enter}");

    expect(mockSend).toHaveBeenCalledWith("another");
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("shows a queued message with a note that it sends after the reply", () => {
    mockHookReturn = {
      ...mockHookReturn,
      isStreaming: true,
      messages: [{ role: "user", content: "hi" }],
      queued: "and tomorrow?",
    };
    render(<ChatPanel {...defaultProps} />);

    expect(screen.getByText("and tomorrow?")).toBeInTheDocument();
    expect(screen.getByText("Sends when the reply finishes")).toBeInTheDocument();
  });

  it("puts a queued message that was not sent back in the input", () => {
    render(<ChatPanel {...defaultProps} />);

    act(() => {
      lastHookOptions?.onQueueReturned?.("what about table 4?");
    });

    expect(screen.getByRole("textbox")).toHaveValue("what about table 4?");
  });

  it("keeps what the user has typed since when a queued message comes back", async () => {
    const user = userEvent.setup();
    render(<ChatPanel {...defaultProps} />);
    await user.type(screen.getByRole("textbox"), "also");

    act(() => {
      lastHookOptions?.onQueueReturned?.("what about table 4?");
    });

    expect(screen.getByRole("textbox")).toHaveValue("what about table 4?\nalso");
  });

  describe("header slots, welcome state, and AgentMark attribution (#13629)", () => {
    it("passes custom headerTitle, headerIcon, live status, and active state to Drawer", () => {
      mockHookReturn = {
        ...mockHookReturn,
        isStreaming: true,
        activeTool: "check_tables",
        messages: [{ role: "user", content: "Check tables" }],
      };
      render(
        <ChatPanel
          {...defaultProps}
          headerTitle="Floor Assistant"
          headerIcon={<svg data-testid="custom-header-icon" />}
          describeTool={() => "Checking tables"}
        />
      );
      expect(screen.getByRole("heading", { name: "Floor Assistant" })).toBeInTheDocument();
      expect(screen.getByTestId("custom-header-icon")).toBeInTheDocument();
      expect(screen.getByText("Checking tables…")).toBeInTheDocument();
      expect(screen.getByRole("dialog").querySelector('[data-active="true"]')).not.toBeNull();
    });

    it("renders matching standalone header bar with derived statuses", () => {
      const { rerender } = render(
        <ChatPanel {...defaultProps} standalone headerTitle="Assistant" />
      );
      expect(screen.getByText("Assistant")).toBeInTheDocument();
      expect(screen.getByText("Ready")).toBeInTheDocument();

      mockHookReturn = { ...mockHookReturn, isStreaming: false };
      rerender(<ChatPanel {...defaultProps} standalone headerTitle="Assistant" incognito />);
      expect(screen.getByText("Incognito")).toBeInTheDocument();

      mockHookReturn = {
        ...mockHookReturn,
        isStreaming: true,
        messages: [{ role: "user", content: "Hi" }],
      };
      rerender(<ChatPanel {...defaultProps} standalone headerTitle="Assistant" />);
      expect(screen.getAllByText("Thinking…").length).toBeGreaterThanOrEqual(1);

      mockHookReturn = {
        ...mockHookReturn,
        isStreaming: false,
        pendingAction: { actionId: "a1", toolName: "book", toolInput: {} },
      };
      rerender(<ChatPanel {...defaultProps} standalone headerTitle="Assistant" />);
      expect(screen.getByText("Needs approval")).toBeInTheDocument();
    });

    it("showHeader={false} drops the title but keeps the status and actions (#15745)", () => {
      render(
        <ChatPanel
          {...defaultProps}
          standalone
          showHeader={false}
          headerTitle="Assistant"
          headerActions={<button type="button">Share</button>}
        />
      );
      expect(screen.queryByText("Assistant")).toBeNull();
      expect(screen.getByText("Ready")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Share" })).toBeInTheDocument();
    });

    it("renders welcome empty state above PromptStarters when empty, and hides once messages exist", () => {
      const { rerender } = render(
        <ChatPanel
          {...defaultProps}
          standalone
          welcome={{ title: "Welcome aboard", description: "Pick a task to begin." }}
          suggestions={[{ label: "Covers", description: "Check covers", prompt: "Covers?" }]}
        />
      );
      const title = screen.getByText("Welcome aboard");
      const starters = screen.getByRole("group", { name: "Ways to start" });
      expect(
        title.compareDocumentPosition(starters) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();

      mockHookReturn = { ...mockHookReturn, messages: [{ role: "user", content: "Hi" }] };
      rerender(
        <ChatPanel
          {...defaultProps}
          standalone
          welcome={{ title: "Welcome aboard", description: "Pick a task to begin." }}
        />
      );
      expect(screen.queryByText("Welcome aboard")).toBeNull();
    });

    it("only mentions suggestions in the default welcome description when starters are visible (#13674)", () => {
      const { rerender } = render(<ChatPanel {...defaultProps} standalone />);
      expect(screen.getByText(enUS.chatWelcomeTitle)).toBeInTheDocument();
      expect(screen.getByText(enUS.chatWelcomeDescription)).toBeInTheDocument();
      expect(screen.queryByText(enUS.chatWelcomeDescriptionWithStarters)).toBeNull();
      expect(screen.getByText(enUS.chatWelcomeDescription).textContent).not.toMatch(
        /starter|suggestion|below/i
      );

      rerender(<ChatPanel {...defaultProps} standalone suggestions={["Check covers"]} />);
      expect(screen.getByText(enUS.chatWelcomeDescriptionWithStarters)).toBeInTheDocument();
      expect(screen.queryByText(enUS.chatWelcomeDescription)).toBeNull();

      rerender(
        <ChatPanel
          {...defaultProps}
          standalone
          welcome={{ title: "Host stand", description: "Ask about arrivals or tables." }}
          suggestions={["Check covers"]}
        />
      );
      expect(screen.getByText("Host stand")).toBeInTheDocument();
      expect(screen.getByText("Ask about arrivals or tables.")).toBeInTheDocument();

      rerender(
        <ChatPanel
          {...defaultProps}
          standalone
          welcome={{ title: "Guest profile", description: "Share notes to add." }}
        />
      );
      expect(screen.queryByText("Host stand")).toBeNull();
      expect(screen.getByText("Guest profile")).toBeInTheDocument();
      expect(screen.getByText("Share notes to add.")).toBeInTheDocument();
    });

    it.each([
      ["es-MX", esMX],
      ["fr-CA", frCA],
    ] as const)(
      "localizes default welcome copy with and without starters for %s (#13674)",
      (_tag, messages) => {
        const { rerender } = render(
          <RialtoLocaleProvider messages={messages}>
            <ChatPanel {...defaultProps} standalone />
          </RialtoLocaleProvider>
        );
        expect(screen.getByText(messages.chatWelcomeTitle)).toBeInTheDocument();
        expect(screen.getByText(messages.chatWelcomeDescription)).toBeInTheDocument();
        expect(screen.queryByText(messages.chatWelcomeDescriptionWithStarters)).toBeNull();

        rerender(
          <RialtoLocaleProvider messages={messages}>
            <ChatPanel {...defaultProps} standalone suggestions={["Tonight"]} />
          </RialtoLocaleProvider>
        );
        expect(screen.getByText(messages.chatWelcomeDescriptionWithStarters)).toBeInTheDocument();
        expect(screen.queryByText(messages.chatWelcomeDescription)).toBeNull();
      }
    );

    it("replaces 3-dot indicator with AgentMark thinking row and shimmering label", () => {
      mockHookReturn = {
        ...mockHookReturn,
        isStreaming: true,
        messages: [{ role: "user", content: "Hi" }],
      };
      const { container } = render(<ChatPanel {...defaultProps} standalone />);
      expect(container.querySelector('[class*="loading"]')).toBeNull();
      expect(container.querySelectorAll('[class*="dot"]').length).toBe(0);
      const thinkingRow = container.querySelector('[class*="thinkingRow"]');
      expect(thinkingRow).not.toBeNull();
      expect(thinkingRow?.querySelector('[data-state="thinking"]')).not.toBeNull();
    });

    it("marks only the in-flight streaming assistant turn as streaming and settles completed turns", () => {
      mockHookReturn = {
        ...mockHookReturn,
        isStreaming: true,
        messages: [
          { role: "user", content: "First" },
          { role: "assistant", content: "Done reply" },
          { role: "user", content: "Second" },
          { role: "assistant", content: "Writing…" },
        ],
      };
      const { container } = render(<ChatPanel {...defaultProps} standalone />);
      const marks = container.querySelectorAll('[class*="assistantMark"]');
      expect(marks).toHaveLength(2);
      expect(marks[0]).toHaveAttribute("data-state", "idle");
      expect(marks[1]).toHaveAttribute("data-state", "streaming");
      const articles = screen.getAllByRole("article", { name: "Agent said" });
      expect(articles[0]).not.toHaveAttribute("data-streaming");
      expect(articles[1]).toHaveAttribute("data-streaming", "true");
    });

    it("renders inline icons on Send and Stop buttons with accessible labels", () => {
      const { rerender } = render(<ChatPanel {...defaultProps} standalone />);
      const sendBtn = screen.getByRole("button", { name: "Send" });
      expect(sendBtn.querySelector("svg")).not.toBeNull();

      mockHookReturn = {
        ...mockHookReturn,
        isStreaming: true,
        messages: [{ role: "user", content: "Hi" }],
      };
      rerender(<ChatPanel {...defaultProps} standalone />);
      const stopBtn = screen.getByRole("button", { name: "Stop" });
      expect(stopBtn.querySelector("svg")).not.toBeNull();
    });
  });
});
