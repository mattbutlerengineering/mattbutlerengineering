import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { vi, describe, it, expect } from "vitest";

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ accessToken: "test-token", isAuthenticated: true }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("../constants/copilotContext.js", () => ({
  HOSPITALITY_DOMAIN_CONTEXT: { schemas: [] },
  useChatRequestContext: () => ({ venueId: "venue-1", timeZone: "America/Los_Angeles" }),
  useChatSuggestions: () => [
    {
      label: "Tonight's overview",
      description: "42 covers across 14 bookings tonight",
      prompt: "How does tonight look?",
    },
  ],
  useChatWelcome: () => ({
    title: "How can I help tonight?",
    description:
      "Ask about reservations, tables, the floor, hours, or guests — and confirm every change before it saves.",
  }),
  useDescribeChatAction: () => () => ({ title: "", details: [] }),
}));

let storageKey: string | undefined = "mbe-hospitality-chat:auth0|u1:venue-1";
vi.mock("../hooks/useChatStorageKey.js", () => ({
  useChatStorageKey: () => storageKey,
}));

const remote = { load: vi.fn() };
vi.mock("../hooks/useChatRemote.js", () => ({
  useChatRemote: () => remote,
}));

vi.mock("../hooks/useRefreshingChatStream.js", () => ({
  useRefreshingChatStream: () => vi.fn(),
}));

const mockOnUndo = vi.fn();
vi.mock("../hooks/useChatUndo.js", () => ({
  useChatUndo: () => mockOnUndo,
}));

vi.mock("../hooks/useChatHandoff.js", () => ({
  useChatHandoffPanel: () => ({
    handoffDraft: { recipients: [] },
    onHandoff: vi.fn(),
  }),
}));

vi.mock("../hooks/useChatHistory.js", () => ({
  useChatHistoryPanel: () => ({
    history: {
      conversations: [{ id: "t1", title: "Friday dinner", updatedAt: "2026-12-20T18:00:00Z" }],
      onOpen: vi.fn(),
      onNew: vi.fn(),
      onDelete: vi.fn(),
    },
    sessionRevision: 0,
    skipAutoLoad: false,
  }),
}));

vi.mock("../components/chat/ChatScopePopover.js", () => ({
  ChatScopePopover: () => <div data-testid="chat-scope-popover">Scope</div>,
}));

vi.mock("../components/chat/OpenHandoffsBanner.js", () => ({
  OpenHandoffsBanner: () => null,
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  StickerPeel: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  ChatPanel: ({
    standalone,
    registry,
    requestContext,
    suggestions,
    resourceIcon,
    headerIcon,
    headerTitle,
    welcome,
    storageKey,
    remote: storedCopy,
    describeTool,
    onUndo,
    toolSkeleton,
    onHighlightRecord,
    resolveRecordRef,
    history,
    agentScope,
    describeDenial,
    onNavigate,
  }: {
    standalone?: boolean;
    registry?: object;
    requestContext?: Record<string, unknown>;
    suggestions?: readonly (string | { label: string; description?: string; prompt?: string })[];
    resourceIcon?: (action: { toolName: string }) => React.ReactNode;
    headerIcon?: React.ReactNode;
    headerTitle?: string;
    welcome?: { title?: string; description?: string };
    storageKey?: string;
    remote?: unknown;
    describeTool?: (toolName: string) => string;
    onUndo?: (actionId: string) => Promise<void>;
    toolSkeleton?: (toolName: string) => React.ReactNode;
    onHighlightRecord?: (ref: { kind: string; id: string } | null) => void;
    resolveRecordRef?: (ctx: { toolName: string }) => { kind: string; id: string } | undefined;
    history?: { conversations: readonly unknown[] };
    agentScope?: { label?: string; content: React.ReactNode };
    describeDenial?: (denial: { toolName: string; reason: string }) => unknown;
    onNavigate?: (target: { page: string }) => void;
  }) => (
    <div
      data-testid="chat-panel"
      data-standalone={standalone}
      data-has-registry={String(Boolean(registry))}
      data-request-context={JSON.stringify(requestContext)}
      data-suggestions={JSON.stringify(suggestions)}
      data-header-title={headerTitle ?? ""}
      data-welcome={welcome ? JSON.stringify(welcome) : ""}
      data-storage-key={storageKey}
      data-has-remote={String(storedCopy === remote)}
      data-has-undo={String(onUndo === mockOnUndo)}
      data-has-tool-skeleton={String(typeof toolSkeleton === "function")}
      data-has-highlight={String(
        typeof onHighlightRecord === "function" && typeof resolveRecordRef === "function"
      )}
      data-has-history={String(Boolean(history && history.conversations.length > 0))}
      data-has-scope={String(Boolean(agentScope))}
      data-has-describe-denial={String(typeof describeDenial === "function")}
      data-has-navigate={String(typeof onNavigate === "function")}
      data-tool-label={describeTool?.("list_today_reservations")}
    >
      <div data-testid="chat-header-icon">{headerIcon}</div>
      Chat Panel
      {resourceIcon?.({ toolName: "create_reservation" })}
    </div>
  ),
}));

vi.mock("@mbe/rialto-catalog", () => ({
  registry: { Card: () => null },
}));

vi.mock("../components/PageHeader.js", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

vi.mock("./LoadingPage.js", () => ({
  LoadingPage: () => <div role="status">Loading</div>,
}));

import { ChatPage } from "./ChatPage";

describe("ChatPage", () => {
  it("offers structured starter suggestions", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId("chat-panel")).toHaveAttribute(
      "data-suggestions",
      JSON.stringify([
        {
          label: "Tonight's overview",
          description: "42 covers across 14 bookings tonight",
          prompt: "How does tonight look?",
        },
      ])
    );
  });

  it("wires toolSkeleton and spatial highlight callbacks to ChatPanel (#13631)", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    const panel = screen.getByTestId("chat-panel");
    expect(panel).toHaveAttribute("data-has-tool-skeleton", "true");
    expect(panel).toHaveAttribute("data-has-highlight", "true");
  });

  it("wires ChatHistory, agentScope, describeDenial, and onNavigate (#13632)", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    const panel = screen.getByTestId("chat-panel");
    expect(panel).toHaveAttribute("data-has-history", "true");
    expect(panel).toHaveAttribute("data-has-scope", "true");
    expect(panel).toHaveAttribute("data-has-describe-denial", "true");
    expect(panel).toHaveAttribute("data-has-navigate", "true");
  });

  it("sends the selected venue and its time zone with every message", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId("chat-panel")).toHaveAttribute(
      "data-request-context",
      JSON.stringify({ venueId: "venue-1", timeZone: "America/Los_Angeles" })
    );
  });

  it("renders ChatPanel in standalone mode", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    const panel = screen.getByTestId("chat-panel");
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveAttribute("data-standalone", "true");
  });

  it("passes the catalog registry so generated elements render as real components", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId("chat-panel")).toHaveAttribute("data-has-registry", "true");
  });

  it("fills the resource sticker slot", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    expect(
      screen.getByTestId("chat-panel").querySelector('[data-resource="reservation"]')
    ).not.toBeNull();
  });

  it("renders a page heading", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    expect(screen.getByRole("heading", { level: 1, name: "Chat" })).toBeInTheDocument();
  });

  it("keeps its conversation under the key the drawer also uses", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId("chat-panel")).toHaveAttribute(
      "data-storage-key",
      "mbe-hospitality-chat:auth0|u1:venue-1"
    );
  });

  it("keeps the conversation in its stored copy as well, so a reload or another device shows it", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId("chat-panel")).toHaveAttribute("data-has-remote", "true");
  });

  it("offers no input until it knows where the conversation is kept, so none is discarded", () => {
    const page = () => (
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );
    storageKey = undefined;
    const { rerender } = render(page());
    expect(screen.queryByTestId("chat-panel")).toBeNull();

    storageKey = "mbe-hospitality-chat:auth0|u1:venue-1";
    rerender(page());
    expect(screen.getByTestId("chat-panel")).toBeInTheDocument();
  });

  it("names a running tool in plain words", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId("chat-panel")).toHaveAttribute(
      "data-tool-label",
      "Checking reservations"
    );
  });

  it("wires onUndo to ChatPanel for 1-tap UndoToast (#12940)", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    expect(screen.getByTestId("chat-panel")).toHaveAttribute("data-has-undo", "true");
  });

  it("passes the matching chat sticker, title, and hospitality welcome copy (#13630)", () => {
    render(
      <MemoryRouter>
        <ChatPage />
      </MemoryRouter>
    );

    const panel = screen.getByTestId("chat-panel");
    expect(panel).toHaveAttribute("data-header-title", "Chat");
    expect(
      screen.getByTestId("chat-header-icon").querySelector('svg[data-resource="chat"]')
    ).not.toBeNull();
    const welcome = JSON.parse(panel.getAttribute("data-welcome") || "{}") as {
      title?: string;
      description?: string;
    };
    expect(welcome.title).toBeTruthy();
    expect(welcome.description).toMatch(/reservations/i);
    expect(welcome.description).toMatch(/tables/i);
    expect(welcome.description).toMatch(/floor/i);
    expect(welcome.description).toMatch(/hours/i);
    expect(welcome.description).toMatch(/guests/i);
  });
});
